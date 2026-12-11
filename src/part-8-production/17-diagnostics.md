# Глава 17. Диагностика и наблюдаемость

> **Что вы изучите:** как собирать логи, метрики и трассы в .NET. Читайте их инструментами `dotnet-*`.
>
> **Уровень:** 🟡 продвинутый
>
> **Время:** примерно 90 минут

## Зачем это нужно

Работающая программа на Go отвечает на вопрос «что случилось» через `pprof`
и `slog`. В .NET те же ответы дают три отдельные подсистемы: логи, метрики
и трассы. Они отличаются по стоимости, точности и времени хранения.

Разработчик, который знает только `Console.WriteLine`, узнаёт о проблеме
после жалобы пользователя. Разработчик, который настроил три сигнала, видит
рост задержки, находит медленный запрос и читает причину в логе. Эта глава
показывает, как включить каждый сигнал и каким инструментом его снять.

## Теория

### Три вида сигналов

Логи, метрики и трассы отвечают на разные вопросы. Выбирайте сигнал по вопросу,
а не по привычке.

| Сигнал | Отвечает на вопрос | Где смотреть |
|---|---|---|
| Лог | что произошло в конкретном случае | файл, консоль, коллектор |
| Метрика | сколько событий и как быстро | агрегаты, `dotnet-counters` |
| Трасса | где ушло время в одном запросе | span-ы, `dotnet-trace`, OpenTelemetry |

```mermaid
flowchart LR
    App[Приложение] --> Logs[Логи ILogger]
    App --> Metrics[Meter]
    App --> Traces[ActivitySource]
    Logs --> Collector[Коллектор OpenTelemetry]
    Metrics --> Collector
    Traces --> Collector
    Collector --> Backend[Хранилище]
    Metrics --> Counters[dotnet-counters]
    Traces --> Trace[dotnet-trace]
```

Метрика дешевле лога. Счётчик увеличивается одной атомарной операцией,
а запись в лог форматирует строку и пишет в поток. Поэтому частые события
измеряют метрикой, а редкие подробности пишут в лог.

### Логи: `ILogger` и структурированные записи

`ILogger<T>` приходит из `Microsoft.Extensions.Logging`. Интерфейс не привязан
к консоли: провайдер выводит запись в консоль, файл, журнал Windows или
коллектор. `ILogger` задаёт шаблон сообщения и отдельные аргументы.

```csharp
using Microsoft.Extensions.Logging;

using ILoggerFactory factory = LoggerFactory.Create(builder =>
{
    builder.AddSimpleConsole(options => options.SingleLine = true);
    builder.SetMinimumLevel(LogLevel.Information);
});
ILogger logger = factory.CreateLogger("Orders");

using IDisposable scope = logger.BeginScope(
    new Dictionary<string, object> { ["OrderId"] = "ord-1" });
logger.LogInformation("Заказ создан, сумма {Amount}", 1500);
```

Шаблон `"Заказ создан, сумма {Amount}"` и аргумент `1500` дают два результата.
Провайдер печатает строку «Заказ создан, сумма 1500». Коллектор получает поля
`Amount=1500` и `OrderId=ord-1` из области. Такой лог называют структурированным.

Интерполяция `$"сумма {amount}"` форматирует строку до вызова. Коллектор
получает готовый текст без полей. Поэтому шаблон и аргументы передают отдельно.

Уровни задают важность записи.

| Уровень | Когда применяют | Виден по умолчанию |
|---|---|---|
| `Trace` | подробные шаги, значения переменных | нет |
| `Debug` | отладка конкретного сценария | нет |
| `Information` | штатные события | да |
| `Warning` | неожиданный случай без отказа | да |
| `Error` | операция не выполнена | да |
| `Critical` | отказ процесса или узла | да |

Фильтр отсекает записи по категории и уровню. Настройку хранят в
`appsettings.json`.

```json
{
  "Logging": {
    "LogLevel": {
      "Default": "Information",
      "Microsoft.AspNetCore": "Warning"
    }
  }
}
```

Категория `Microsoft.AspNetCore` получает порог `Warning`. Шумные записи
фреймворка исчезают, а записи приложения остаются. В коде тот же отсев делает
`builder.AddFilter("Microsoft.AspNetCore", LogLevel.Warning)`.

Область (`scope`) добавляет поля ко всем записям внутри блока. Скоуп
`BeginScope` возвращает `IDisposable`, а `using` закрывает область. В ASP.NET
Core область с идентификатором запроса создаётся автоматически.

`Serilog` заменяет провайдеры `ILogger` на свой конвейер. Он умеет писать
в файл с ротацией, в Seq и в Elasticsearch. Подключение занимает одну строку:
`builder.Host.UseSerilog(...)`. Синтаксис сообщений остаётся прежним: шаблон
и аргументы. Начинайте с встроенных провайдеров. `Serilog` подключайте,
когда нужен файл, JSON или внешний приёмник.

### Метрики: `System.Diagnostics.Metrics`

Пространство `System.Diagnostics.Metrics` входит в платформу. `Meter` это
источник инструментов. `Counter<T>` считает события. `Histogram<T>`
записывает распределение значений, например задержек.

```csharp
using System.Diagnostics.Metrics;

using var meter = new Meter("Course.Orders", "1.0.0");
Counter<long> created = meter.CreateCounter<long>("orders.created");
Histogram<double> duration = meter.CreateHistogram<double>("orders.duration", unit: "ms");

created.Add(1, new KeyValuePair<string, object?>("status", "new"));
duration.Record(12.5);
```

`Meter` создают один раз на приложение, а не на запрос. Инструменты живут
столько же, сколько `Meter`. Метки (`tags`) задают измерение: статус, метод,
код ответа. Метка с высокой кардинальностью, например идентификатор заказа,
раздувает хранилище. Не берите её.

Слушатель читает измерения в том же процессе. `MeterListener` перехватывает
любой инструмент, который включили через `EnableMeasurementEvents`.

<!-- runnable -->
```csharp
using System;
using System.Collections.Generic;
using System.Diagnostics.Metrics;

var readings = new List<string>();

using var meter = new Meter("Course.Orders", "1.0.0");
var created = meter.CreateCounter<long>("orders.created", unit: "orders", description: "Число созданных заказов");
var duration = meter.CreateHistogram<double>("orders.duration", unit: "ms", description: "Длительность обработки");

// Слушатель читает измерения в том же процессе.
using var listener = new MeterListener
{
    InstrumentPublished = (instrument, l) =>
    {
        if (instrument.Meter.Name == meter.Name)
        {
            l.EnableMeasurementEvents(instrument);
        }
    },
};

listener.SetMeasurementEventCallback<long>((instrument, value, tags, state) =>
    readings.Add($"{instrument.Name}={value}"));
listener.SetMeasurementEventCallback<double>((instrument, value, tags, state) =>
    readings.Add($"{instrument.Name}={value.ToString("F1", System.Globalization.CultureInfo.InvariantCulture)}"));
listener.Start();

created.Add(1, new KeyValuePair<string, object?>("status", "new"));
created.Add(1, new KeyValuePair<string, object?>("status", "paid"));
duration.Record(12.5);
duration.Record(31.0);

foreach (var reading in readings)
{
    Console.WriteLine(reading);
}
```

```text
orders.created=1
orders.created=1
orders.duration=12.5
orders.duration=31.0
```

Тот же `Meter` видит внешний инструмент `dotnet-counters`. Он подключается
к работающему процессу и печатает значения в терминал.

```bash
dotnet-counters ps
dotnet-counters monitor --process-id 12345 --counters Course.Orders
```

`dotnet-counters ps` печатает список процессов с идентификаторами. Вторая
команда показывает счётчики из `Meter` с именем `Course.Orders`. Кроме своих
инструментов, `dotnet-counters` показывает счётчики CLR: `cpu-usage`,
`gc-heap-size`, `gen-0-gc-count`, `threadpool-thread-count`.

В рабочей среде метрики отправляют в коллектор. Пакет OpenTelemetry
регистрирует `Meter` и экспортирует значения по протоколу OTLP.

```csharp
builder.Services.AddOpenTelemetry()
    .WithMetrics(metrics => metrics
        .AddMeter("Course.Orders")
        .AddOtlpExporter());
```

`AddMeter` включает инструменты с указанным именем. `AddOtlpExporter` шлёт
данные на коллектор. Адрес задаёт переменная `OTEL_EXPORTER_OTLP_ENDPOINT`.

### Трассировка: `ActivitySource` и `Activity`

Трасса описывает путь одного запроса. Единица трассы это `Activity`, аналог
span в OpenTelemetry. Источник `ActivitySource` создаёт активности. Пока
слушателя нет, `StartActivity` возвращает `null`. Код обязан это учитывать.

<!-- runnable -->
```csharp
using System;
using System.Diagnostics;
using System.Linq;

using var source = new ActivitySource("Course.Orders");
using var listener = new ActivityListener
{
    ShouldListenTo = s => s.Name == source.Name,
    Sample = (ref ActivityCreationOptions<ActivityContext> options) => ActivitySamplingResult.AllDataAndRecorded,
};
ActivitySource.AddActivityListener(listener);

using (Activity? activity = source.StartActivity("create-order"))
{
    if (activity is null)
    {
        Console.WriteLine("span=missing");
        return;
    }

    activity.SetTag("order.id", "ord-1");
    activity.AddEvent(new ActivityEvent("validated"));

    Console.WriteLine($"span={activity.DisplayName}");
    Console.WriteLine($"trace_id_length={activity.TraceId.ToHexString().Length}");
    Console.WriteLine($"tags={activity.TagObjects.Count()}");
    Console.WriteLine($"events={activity.Events.Count()}");
}
```

```text
span=create-order
trace_id_length=32
tags=1
events=1
```

`Activity.TraceId` содержит 128 бит, или 32 шестнадцатеричных знака. `Id`
содержит идентификатор в форме заголовка W3C `traceparent`. Вложенные
активности получают один `TraceId` и ссылку на родителя. Так трасса образует
дерево.

Слушатель решает, записывать активность или отбросить. Решение принимает
`Sample`. Значение `AllDataAndRecorded` включает полную запись. Значение
`PropagationData` сохраняет только идентификаторы для связи. Сэмплирование
снижает стоимость: при тысяче запросов в секунду полная запись дорога.

`ActivitySource` не печатает данные сам. Экспортёр читает активности через
слушателя. OpenTelemetry подключают так.

```csharp
builder.Services.AddOpenTelemetry()
    .WithTracing(tracing => tracing
        .AddSource("Course.Orders")
        .AddAspNetCoreInstrumentation()
        .AddOtlpExporter());
```

`AddAspNetCoreInstrumentation` создаёт активность на каждый HTTP-запрос.
Ваша активность становится дочерней. Один `TraceId` связывает запрос,
обращение к базе и исходящий вызов.

Снять трассу с процесса без кода позволяет `dotnet-trace`. Он использует
EventPipe и не требует изменения приложения.

```bash
dotnet-trace collect --process-id 12345 --providers Microsoft-DotNETCore-SampleProfiler
dotnet-trace report trace.nettrace topN --number 20
```

Первая команда пишет файл `trace.nettrace`. Вторая печатает двадцать функций
с наибольшим временем. Для чтения на другой машине используйте
`dotnet-trace convert trace.nettrace --format speedscope`.

### Инструменты

Все инструменты ставят как глобальные средства `dotnet tool install --global`.
Имя пакета совпадает с именем команды, например `dotnet-counters`.

| Инструмент | Что снимает | Основная команда |
|---|---|---|
| `dotnet-counters` | метрики в реальном времени | `dotnet-counters monitor -p <pid>` |
| `dotnet-trace` | трассу EventPipe | `dotnet-trace collect -p <pid>` |
| `dotnet-dump` | полный дамп памяти | `dotnet-dump collect -p <pid>` |
| `dotnet-gcdump` | граф управляемой кучи | `dotnet-gcdump collect -p <pid>` |
| `dotnet-stack` | стеки всех потоков | `dotnet-stack report -p <pid>` |

`dotnet-dump collect` создаёт файл для отладчика. Дамп содержит управляемую
кучу, стеки потоков, список модулей, таблицу дескрипторов и очередь
финализации. Размер файла равен размеру кучи, поэтому дамп берут по требованию.

`dotnet-gcdump collect` создаёт снимок кучи легче дампа. Он хранит типы,
число объектов и связи, но не содержимое полей. Такой файл открывают в Visual
Studio или в `dotnet-gcdump report`.

`dotnet-stack report` печатает стек каждого потока. Команда помогает найти
взаимную блокировку и зависший поток.

### Поиск утечек

Утечка в .NET означает, что объект остался достижимым. Сборщик мусора не
может его удалить, хотя логически объект больше не нужен. Типичная причина,
подписка на событие или статический список без очистки.

Пример удерживает сто тысяч заказов в списке. Программа печатает число
объектов и нижнюю оценку выделенной памяти.

<!-- runnable -->
```csharp
using System;
using System.Collections.Generic;

var orders = new List<Order>();

long before = GC.GetAllocatedBytesForCurrentThread();
for (int i = 0; i < 100_000; i++)
{
    orders.Add(new Order(i, i * 10L));
}
long allocated = GC.GetAllocatedBytesForCurrentThread() - before;

Console.WriteLine($"orders={orders.Count}");
Console.WriteLine($"allocated_at_least_4_mb={allocated >= 4_000_000}");
Console.WriteLine($"first={orders[0]}");
Console.WriteLine($"last={orders[^1]}");

public sealed record Order(int Id, long Amount);
```

```text
orders=100000
allocated_at_least_4_mb=True
first=Order { Id = 0, Amount = 0 }
last=Order { Id = 99999, Amount = 999990 }
```

Точное число байтов зависит от версии среды выполнения. Поэтому пример
сравнивает значение с порогом, а не печатает его. Проверить тип и число
объектов в куче позволяет снимок.

```bash
dotnet run --file allocations.cs
dotnet-gcdump ps
dotnet-gcdump collect --process-id 12345 --output orders.gcdump
dotnet-gcdump report orders.gcdump
```

Отчёт печатает строку с типом `Order` и числом экземпляров. Если число растёт
от снимка к снимку, объекты кто-то удерживает. Найдите корень удержания:
статическое поле, подписку, кэш без ограничения. Исправление убирает ссылку,
и сборщик мусора освобождает объекты. Так же ищут утечки через подписки на
события: отписка в `Dispose` разрывает ссылку.

### Производительность: BenchmarkDotNet

`dotnet-counters` показывает проблему в целом, а бенчмарк измеряет конкретный
метод. `BenchmarkDotNet` прогревает код, отделяет замеры и считает разброс.
Атрибут `MemoryDiagnoser` добавляет аллокации и число сборок мусора.

```csharp
using BenchmarkDotNet.Attributes;

[MemoryDiagnoser]
public class ConcatBenchmarks
{
    [Benchmark]
    public string Interpolation() => $"order-{1}-paid";
}
```

```bash
dotnet run -c Release --filter *ConcatBenchmarks*
```

Запускайте бенчмарк в конфигурации `Release`. В `Debug` оптимизации выключены,
и числа не имеют смысла. Не запускайте бенчмарк под профайлером и на машине
с чужой нагрузкой.

## Под капотом

Все три сигнала опираются на `EventSource`. Это встроенный механизм
трассировки: компонент объявляет события с типизированными полями. `Meter`
и `ActivitySource` внутри тоже пишут через `EventSource` с именами
`System.Diagnostics.Metrics` и `System.Diagnostics.DiagnosticSource`.

`EventListener` подписывается на `EventSource` в том же процессе. `dotnet-trace`
подписывается извне через `EventPipe`. `EventPipe` это канал диагностики:
процесс открывает сокет, инструмент подключается и читает события. Код
приложения не меняется. Тот же канал используют `dotnet-counters`,
`dotnet-gcdump` и отладчик.

Сэмплирующий профайлер не записывает каждый вызов. Он периодически снимает
стек всех потоков, например каждую миллисекунду. По числу попаданий
восстанавливают распределение времени. Метод, который часто оказывался на
вершине стека, потратил больше времени. Такой подход дешевле точной
инструментации и достаточно точен для поиска горячих мест.

Дамп это снимок процесса. В управляемой части он содержит объекты кучи.
К ним прилагаются адреса, ссылки и стеки потоков с локальными переменными.
Дамп также хранит статические поля, дескрипторы `GCHandle` и очередь
финализации. Анализ дампа ищет путь
от корня до крупного объекта. Корень это статическое поле, стек потока или
дескриптор. `dotnet-gcdump` хранит только граф типов, поэтому файл меньше
и не содержит значений полей.

## Сравнение с Go и C++

| Задача | Go | .NET |
|---|---|---|
| Структурированные логи | `log/slog` | `ILogger` с шаблонами |
| Метрики | `expvar`, клиент Prometheus | `Meter`, `Counter`, `Histogram` |
| Профиль CPU | `net/http/pprof` | `dotnet-trace`, сэмплирующий профайлер |
| Профиль кучи | `pprof` heap | `dotnet-gcdump`, `dotnet-dump` |
| Трассы | OpenTelemetry SDK | `ActivitySource`, OpenTelemetry |
| Счётчики процесса | нет встроенных | `dotnet-counters` с счётчиками CLR |

В Go профилировщик встроен в стандартную библиотеку и доступен по HTTP.
В .NET профилировщик отдельный процесс, а приложение открывает канал
диагностики. Оба подхода не требуют пересборки.

`slog` и `ILogger` близки: оба принимают шаблон и поля. `slog` хранит поля
в `slog.Attr`, `ILogger` передаёт их аргументами шаблона. Провайдеры `ILogger`
подключаются через контейнер зависимостей, приёмники `slog` задаёт
`Handler`.

В C++ наблюдаемость собирают из внешних библиотек: spdlog, Prometheus client,
OpenTelemetry C++. Единого встроенного механизма нет. В .NET `Meter`
и `ActivitySource` входят в платформу, а экспорт добавляет OpenTelemetry.

## Ошибки новичков

- **Интерполяция в сообщении лога.** Симптом: в коллекторе нет полей, только
  текст. Причина: `$"..."` форматирует строку до вызова `LogInformation`.
  Исправление: передавайте шаблон и аргументы отдельно.
- **`StartActivity` без проверки на `null`.** Симптом: `NullReferenceException`
  в строке с `activity.DisplayName`. Причина: без слушателя метод возвращает
  `null`. Исправление: проверяйте результат или используйте `?.`.
- **Метка с высокой кардинальностью.** Симптом: хранилище метрик растёт без
  предела. Причина: идентификатор заказа или пользователя попал в `tags`.
  Исправление: оставьте ограниченный набор значений.
- **`Meter` на каждый запрос.** Симптом: число инструментов и память растут.
  Причина: `Meter` создают в обработчике. Исправление: создайте один
  статический `Meter` на приложение.
- **`GC.Collect` перед замером.** Симптом: бенчмарк показывает нереальные
  числа. Причина: ручной вызов искажает работу сборщика. Исправление: не
  вызывайте `GC.Collect` и доверьте прогрев `BenchmarkDotNet`.

## Практика

### Задание 1. Счётчик и гистограмма с метками

**Цель:** научиться создавать инструменты и читать их через `MeterListener`.

**Условие:** возьмите пример с `Meter`. Добавьте счётчик `orders.failed`
с меткой `reason`. Запишите два отказа с причинами `timeout` и `validation`.
Выведите все измерения в формате `имя=значение`, по одному в строке.

**Критерии приёмки:**

- программа выводит строки `orders.failed=1` дважды;
- метки не попадают в вывод, но передаются в измерение;
- программа завершается с кодом 0.

**Подсказка:** тип `long` уже зарегистрирован для счётчиков. Добавьте
`CreateCounter<long>` и вызовите `Add` дважды.

<details>
<summary>Решение</summary>

```csharp
using System;
using System.Collections.Generic;
using System.Diagnostics.Metrics;

var readings = new List<string>();

using var meter = new Meter("Course.Orders", "1.0.0");
var failed = meter.CreateCounter<long>("orders.failed", unit: "orders");

using var listener = new MeterListener
{
    InstrumentPublished = (instrument, l) =>
    {
        if (instrument.Meter.Name == meter.Name)
        {
            l.EnableMeasurementEvents(instrument);
        }
    },
};

listener.SetMeasurementEventCallback<long>((instrument, value, tags, state) =>
    readings.Add($"{instrument.Name}={value}"));
listener.Start();

failed.Add(1, new KeyValuePair<string, object?>("reason", "timeout"));
failed.Add(1, new KeyValuePair<string, object?>("reason", "validation"));

foreach (var reading in readings)
{
    Console.WriteLine(reading);
}
```

Счётчик один, измерений два. Метка описывает причину отказа и не меняет
имя инструмента.

</details>

### Задание 2. Фильтр логирования

**Цель:** настроить отсев записей фреймворка через конфигурацию.

**Условие:** создайте `appsettings.json` с фильтром из раздела теории.
Запустите приложение с уровнем `Debug` для своей категории и `Warning`
для `Microsoft.AspNetCore`. Проверьте, что запись `Information` из категории
`Microsoft.AspNetCore` не печатается.

**Критерии приёмки:**

- запись приложения уровня `Debug` видна;
- запись `Microsoft.AspNetCore` уровня `Information` не видна;
- запись `Microsoft.AspNetCore` уровня `Warning` видна.

**Подсказка:** категорию задаёт `factory.CreateLogger("Microsoft.AspNetCore.Routing")`.
Порог берётся из самого длинного совпадающего префикса.

<details>
<summary>Решение</summary>

```json
{
  "Logging": {
    "LogLevel": {
      "Default": "Debug",
      "Microsoft.AspNetCore": "Warning"
    }
  }
}
```

```csharp
ILoggerFactory factory = LoggerFactory.Create(builder =>
{
    builder.AddConfiguration(configuration.GetSection("Logging"));
    builder.AddSimpleConsole();
});
factory.CreateLogger("Orders").LogDebug("Отладка приложения");
factory.CreateLogger("Microsoft.AspNetCore.Routing").LogInformation("Маршрут найден");
factory.CreateLogger("Microsoft.AspNetCore.Routing").LogWarning("Маршрут не найден");
```

Первая и третья записи видны, вторая отсеяна. Фильтр работает по префиксу
категории, поэтому `Microsoft.AspNetCore.Routing` попадает под правило
`Microsoft.AspNetCore`.

</details>

### Задание 3. Снимок кучи

**Цель:** найти тип и число объектов в управляемой куче.

**Условие:** возьмите пример с утечкой. Добавьте паузу на ожидание клавиши
перед выходом. Снимите снимок командой `dotnet-gcdump collect`. Получите
отчёт и найдите тип `Order`.

**Критерии приёмки:**

- отчёт содержит тип `Order`;
- число экземпляров `Order` не меньше 100000;
- файл `.gcdump` создан в текущем каталоге.

**Подсказка:** идентификатор процесса печатает `dotnet-gcdump ps`. Не
закрывайте программу до конца снятия снимка.

<details>
<summary>Решение</summary>

```bash
dotnet run --file allocations.cs
dotnet-gcdump ps
dotnet-gcdump collect --process-id 12345 --output orders.gcdump
dotnet-gcdump report orders.gcdump
```

Перед снятием снимка добавьте в программу ожидание клавиши: `Console.ReadLine()`
в конце. Список `orders` держит все объекты достижимыми, поэтому сборщик мусора
их не удаляет. Отчёт показывает число экземпляров и суммарный размер. Рост числа
между снимками указывает на утечку.

</details>

## Вопросы для самопроверки

1. Почему шаблон сообщения и аргумент передают в `ILogger` отдельно?
2. Чем `Counter<T>` отличается от `Histogram<T>` по смыслу и по данным?
3. Почему метку с идентификатором заказа считают вредной?
4. Что вернёт `ActivitySource.StartActivity`, если слушателя нет?
5. Чем `dotnet-gcdump` отличается от `dotnet-dump` по содержимому файла?
6. Как `dotnet-trace` получает события из работающего процесса без изменения кода?
7. Что делает сэмплирующий профайлер и почему он дешевле точной инструментации?

## Что дальше

- [Глава 18. Итоговый проект](18-capstone.md) собирает все темы курса в одно
  решение с метрикой, трассой и структурированными логами.
- [Приложение C. Источники и план развития](../appendix/c-resources.md) даёт
  ссылки на документацию по диагностике и план обучения после курса.
- [Глава 10. Сборка мусора](../part-5-concurrency/10-gc.md) объясняет, какие
  объекты сборщик считает достижимыми и почему утечка возможна.

## Источники

- [Logging in .NET](https://learn.microsoft.com/en-us/dotnet/core/extensions/logging): `ILogger`, уровни, области и провайдеры.
- [Metrics in .NET](https://learn.microsoft.com/en-us/dotnet/core/diagnostics/metrics): `Meter`, `Counter` и `Histogram`.
- [Distributed tracing in .NET](https://learn.microsoft.com/en-us/dotnet/core/diagnostics/distributed-tracing): `ActivitySource`, `Activity` и контекст.
- [dotnet-counters](https://learn.microsoft.com/en-us/dotnet/core/diagnostics/dotnet-counters): просмотр счётчиков работающего процесса.
- [dotnet-trace](https://learn.microsoft.com/en-us/dotnet/core/diagnostics/dotnet-trace): сбор и анализ трассы EventPipe.
- [dotnet-dump](https://learn.microsoft.com/en-us/dotnet/core/diagnostics/dotnet-dump): дамп процесса и анализ кучи.
- [dotnet-gcdump](https://learn.microsoft.com/en-us/dotnet/core/diagnostics/dotnet-gcdump): снимок графа управляемой кучи.
- [dotnet-stack](https://learn.microsoft.com/en-us/dotnet/core/diagnostics/dotnet-stack): стеки потоков работающего процесса.
- [EventPipe](https://learn.microsoft.com/en-us/dotnet/core/diagnostics/eventpipe): устройство канала диагностики.
- [OpenTelemetry .NET](https://opentelemetry.io/docs/languages/dotnet/): экспорт метрик и трасс по OTLP.
- [BenchmarkDotNet](https://benchmarkdotnet.org/): замеры производительности и `MemoryDiagnoser`.
- [Serilog](https://github.com/serilog/serilog): структурированные логи и приёмники.
- [dotnet/diagnostics](https://github.com/dotnet/diagnostics): исходный код инструментов `dotnet-*`.
