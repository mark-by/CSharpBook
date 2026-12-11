# Глава 9. Исключения и освобождение ресурсов

> **Что вы изучите:** обработку исключений и фильтры. Шаблон `IDisposable` и повторный `throw`.
>
> **Уровень:** 🔵 средний
>
> **Время:** примерно 65 минут

## Зачем это нужно

В Go ошибку возвращают значением и проверяют после вызова. Исключения C#
передают управление сразу в обработчик и пропускают промежуточный код. Такой
механизм упрощает сигнатуры, но меняет поток выполнения и стоит дороже.

Ресурсы в C# освобождают явно через `IDisposable`. Сборка мусора освобождает
память, но не файлы, сокеты и дескрипторы. `using` превращается в
`try`/`finally` и гарантирует вызов `Dispose()`.

Глава показывает порядок обработки исключений, стоимость `throw` и шаблон
освобождения. Примеры печатают порядок вызовов, поэтому поведение видно.

## Теория

### try, catch, finally

`try` содержит код, который может бросить исключение. `catch` перехватывает
исключение определённого типа. `finally` выполняется всегда: после `try`,
после `catch` и при выходе из метода через `return`.

```csharp
try
{
    OpenFile();
}
catch (IOException ex)
{
    Log(ex);
}
finally
{
    CloseFile();
}
```

Первый подходящий `catch` получает управление, остальные не выполняются. Общий
`catch (Exception)` ставят последним. `catch` без типа перехватывает всё,
включая серьёзные ошибки среды, и скрывает их.

`finally` не выполняют при аварийном завершении процесса. `Environment.FailFast`
и `StackOverflowException` обрывают выполнение без `finally`.

### Фильтры when

Фильтр `when` проверяет условие до раскрутки стека. Если условие ложно,
исключение идёт дальше, а стек остаётся целым. Фильтр выбирает обработчик по
коду ошибки или сообщению.

<!-- runnable -->
```csharp
try
{
    Process(42);
}
catch (Exception ex) when (ex.Message.Contains("42"))
{
    Console.WriteLine("фильтр поймал 42");
}

try
{
    Process(7);
}
catch (Exception ex) when (ex.Message.Contains("42"))
{
    Console.WriteLine("эта ветка не выполнится");
}
catch (Exception ex)
{
    Console.WriteLine("общий catch: " + ex.Message);
}

static void Process(int code) => throw new ArgumentException($"код {code}");
```

```text
фильтр поймал 42
общий catch: код 7
```

Фильтр выполняется до `finally` внешних блоков. Если фильтр вернул `false`,
среда продолжает поиск обработчика. Побочные эффекты в фильтре допустимы, но
фильтр может выполниться при каждом проходе поиска.

### throw и повторный throw

`throw;` повторно бросает текущее исключение и сохраняет исходную трассу.
`throw ex;` бросает объект как новое исключение и обнуляет трассу.

<!-- runnable -->
```csharp
#pragma warning disable CA2200
try
{
    Layer1();
}
catch (InvalidOperationException ex)
{
    Console.WriteLine($"throw: сохраняет Layer3 = {ex.StackTrace!.Contains("Layer3")}");
}

try
{
    Layer2WithThrowEx();
}
catch (InvalidOperationException ex)
{
    Console.WriteLine($"throw ex: сохраняет Layer3 = {ex.StackTrace!.Contains("Layer3")}");
}

static void Layer3() => throw new InvalidOperationException("сбой");
static void Layer2() => Layer3();
static void Layer1() => Layer2();

static void Layer2WithThrowEx()
{
    try
    {
        Layer3();
    }
    catch (InvalidOperationException ex)
    {
        throw ex;
    }
}
```

```text
throw: сохраняет Layer3 = True
throw ex: сохраняет Layer3 = False
```

После `throw ex` трасса начинается с метода `Layer2WithThrowEx`, информация
о `Layer3` теряется. Компилятор предупреждает об этом правилом CA2200. Для
повторного броска пишите `throw;` без переменной.

### Вложенные исключения и AggregateException

Новое исключение хранит причину в свойстве `InnerException`. Конструктор с
параметром `innerException` записывает её.

```csharp
catch (IOException ex)
{
    throw new ConfigurationException("не удалось прочитать конфигурацию", ex);
}
```

`Message` внешнего исключения не содержит текст внутреннего. При логировании
печатайте цепочку через `ex.ToString()` или обходите `InnerException`.

`AggregateException` хранит несколько исключений в `InnerExceptions`. Его
возвращают операции над задачами: `Task.WhenAll`, `Parallel.For`. Метод
`Flatten()` разворачивает вложенные `AggregateException` в один список.
`await` разворачивает `AggregateException` и бросает первое внутреннее
исключение, поэтому в асинхронном коде этот тип видят реже.

### Виды исключений и свои типы

Стандартная библиотека задаёт иерархию исключений. Тип выбирают по смыслу
ошибки.

| Тип | Когда применяют |
|---|---|
| `ArgumentException` | неверный аргумент метода |
| `ArgumentNullException` | аргумент равен `null` |
| `ArgumentOutOfRangeException` | значение вне диапазона |
| `InvalidOperationException` | операция запрещена в текущем состоянии |
| `NotSupportedException` | операция не поддерживается типом |
| `ObjectDisposedException` | объект уже освобождён |
| `FormatException` | строка имеет неверный формат |
| `IOException` | ошибка ввода и вывода |

Своё исключение объявляют, когда вызывающий код различает ошибки предметной
области. Тип делают `sealed` и добавляют конструкторы с сообщением и причиной.
Не наследуйте от `ApplicationException`: тип не даёт преимуществ. Не бросайте
`Exception` напрямую: вызывающий код не отличит вашу ошибку от чужой.

### IDisposable, using и using-объявление

`IDisposable` объявляет метод `Dispose()`. Его вызывают, когда ресурс больше
не нужен. `using` гарантирует вызов даже при исключении.

```csharp
using (var stream = File.OpenRead(path))
{
    Read(stream);
}
```

`using`-объявление короче: объект освобождается в конце области видимости.

```csharp
using var stream = File.OpenRead(path);
Read(stream); // Dispose вызовется при выходе из метода
```

`using` компилируется в `try`/`finally` с проверкой на `null`. Поэтому
`Dispose()` вызывается и при выходе через `return`.

Ресурс с асинхронным освобождением реализует `IAsyncDisposable`. Метод
`DisposeAsync()` возвращает `ValueTask`, освобождение выполняют через
`await using`. Синхронный `using` для такого ресурса не подходит.

```csharp
await using var connection = new AsyncConnection();
await connection.SendAsync(data);
```

### Dispose и финализатор

Финализатор вызывают перед сборкой объекта, если `Dispose()` не вызвали.
Финализатор работает в отдельном потоке и в неопределённый момент, поэтому
он не заменяет `Dispose()`.

Шаблон освобождения:

- публичный `Dispose()` вызывает `Dispose(true)` и `GC.SuppressFinalize(this)`;
- приватный `Dispose(bool)` освобождает ресурсы один раз;
- финализатор вызывает `Dispose(false)`;
- флаг `_disposed` защищает от повторного освобождения.

Финализатор нужен, только если тип владеет неуправляемым ресурсом напрямую.
Обычно ресурс оборачивают в `SafeHandle`. `SafeHandle` сам реализует
финализатор и освобождение, а классу остаётся вызвать `Dispose()`.

<!-- runnable -->
```csharp
var resource = new Resource();
using (resource)
{
    Console.WriteLine("использование");
}

Console.WriteLine($"освобождён: {resource.Disposed}");
Console.WriteLine($"финализатор подавлен: {resource.FinalizerSuppressed}");
resource.Dispose();
Console.WriteLine($"вызовов Dispose: {resource.DisposeCalls}");
Console.WriteLine($"освобождён: {resource.Disposed}");

sealed class Resource : IDisposable
{
    private bool _disposed;

    public bool Disposed => _disposed;
    public bool FinalizerSuppressed { get; private set; }
    public int DisposeCalls { get; private set; }

    public void Dispose()
    {
        DisposeCalls++;
        Dispose(true);
        GC.SuppressFinalize(this);
        FinalizerSuppressed = true;
    }

    private void Dispose(bool disposing)
    {
        if (_disposed)
        {
            return;
        }

        if (disposing)
        {
            Console.WriteLine("освобождение ресурса");
        }

        _disposed = true;
    }

    ~Resource()
    {
        Dispose(false);
    }
}
```

```text
использование
освобождение ресурса
освобождён: True
финализатор подавлен: True
вызовов Dispose: 2
освобождён: True
```

Повторный `Dispose()` безопасен: флаг `_disposed` останавливает освобождение.
`GC.SuppressFinalize` сообщает сборщику, что финализатор не нужен. Свойство
`FinalizerSuppressed` запоминает этот факт для проверки.

### Порядок finally и Dispose

`using` не меняет порядок `finally`. Освобождение идёт изнутри наружу:
сначала внутренний ресурс, затем `catch`, затем внешний `finally`.

<!-- runnable -->
```csharp
try
{
    Console.WriteLine("try");
    using var resource = new Marker("внутренний");
    throw new InvalidOperationException("сбой");
}
catch (InvalidOperationException ex)
{
    Console.WriteLine($"catch: {ex.Message}");
}
finally
{
    Console.WriteLine("finally");
}

sealed class Marker : IDisposable
{
    private readonly string _name;

    public Marker(string name) => _name = name;

    public void Dispose() => Console.WriteLine($"Dispose {_name}");
}
```

```text
try
Dispose внутренний
catch: сбой
finally
```

`Dispose` срабатывает до `catch` внешнего `try`, потому что `using` вложен
внутрь. Такой порядок важен: обработчик видит уже освобождённые ресурсы.

### TryParse и TryGetValue

Исключение стоит дорого: среда создаёт объект, снимает трассу стека и
раскручивает кадры. Для ожидаемой ошибки применяют методы `Try`.

`TryParse` возвращает `bool` и записывает результат в `out`-параметр.
`TryGetValue` так же работает со словарём. Оба метода не бросают исключение
при обычной ошибке. Для сложных результатов применяют тип `Result<T>`:
значение или описание ошибки. Исключение дороже возврата: создание объекта,
запись трассы и раскрутка стека. `throw` не подходит для управления потоком
в горячем цикле. Сохраняйте его для нарушенных инвариантов и отказов внешних
ресурсов.

## Под капотом

### Таблицы обработки исключений

Компилятор не вставляет проверки после каждой инструкции. Он строит таблицу
защищённых областей и обработчиков. Таблица живёт в метаданных метода, в
секции обработки исключений.

| Поле записи | Смысл |
|---|---|
| начало и длина `try` | диапазон защищённых инструкций IL |
| начало и длина обработчика | код `catch` или `finally` |
| тип исключения | класс, который ловит обработчик |
| фильтр | ссылка на код условия `when` |
| вид записи | `catch`, `filter`, `finally`, `fault` |

Когда исключение выходит за границу защищённой области, CLR ищет запись,
которая покрывает адрес броска. Поиск идёт по вложенным областям от
внутренней к внешней.

### Две фазы обработки

Обработка проходит две фазы. Первая ищет обработчик и не меняет стек. Вторая
раскручивает стек и выполняет `finally` по пути.

```mermaid
flowchart TD
    A["throw"] --> B["Первая фаза: поиск записи"]
    B --> C{"Найден обработчик?"}
    C -->|нет| D["Завершение процесса или внешний обработчик"]
    C -->|да| E{"Есть фильтр when?"}
    E -->|да| F{"Фильтр вернул true?"}
    F -->|нет| B
    F -->|да| G["Вторая фаза: раскрутка стека"]
    E -->|нет| G
    G --> H["Выполнить finally по пути"]
    H --> I["Выполнить catch"]
```

Фильтр работает в первой фазе, пока стек ещё цел. Поэтому исключение из
фильтра считается вложенным и не запускает повторный поиск для того же кадра.
После выбора обработчика начинается раскрутка: CLR выполняет `finally` во
всех вложенных областях.

### Трасса стека и ExceptionDispatchInfo

`StackTrace` строится при создании исключения. Среда записывает адреса кадров
и позже переводит их в имена методов и номера строк. Запись трассы стоит
дорого при частых исключениях.

`throw ex` создаёт новое исключение с точки текущего кадра. `throw;`
переиспользует объект и его трассу. `ExceptionDispatchInfo.Capture(ex).Throw()`
сохраняет трассу при броске из другого места. Так работают `Task` и `await`:
исключение переносят между потоками без потери исходных кадров.

### Освобождение и сборка мусора

Объект с финализатором попадает в очередь финализации. Он переживает первую
сборку и освобождается позже, после вызова финализатора. Это удлиняет жизнь
объекта и задерживает освобождение его полей.

`GC.SuppressFinalize(this)` снимает объект с очереди. Вызовите его в
`Dispose()`, если освобождение уже выполнено. `SafeHandle` делает это внутри
и корректно работает при завершении процесса.

## Сравнение с Go и C++

| Свойство | Go | C# | C++ |
|---|---|---|---|
| Передача ошибки | `error` в возврате | исключение | исключение или код |
| Гарантия освобождения | `defer` | `using`, `finally` | деструктор, RAII |
| Фильтр обработчика | нет | `when` | нет стандартного |
| Стоимость ошибки | дешёвая | дорогая при `throw` | зависит от реализации |
| Повторный бросок | `return err` | `throw;` | `throw;` |

`defer` в Go ближе к `finally`: он выполняется при выходе из функции. `using`
привязан к области видимости и вызывает `Dispose` детерминированно. В C++
деструктор вызывается при разрушении объекта по RAII, а исключения
разворачивают стек с вызовом деструкторов.

В Go панику применяют для программных ошибок, а не для ожидаемых сбоев.
В C# исключение это основной механизм передачи ошибки. Поэтому границы
обработки проектируют явно: где ловить, что логировать, что пробрасывать.

## Ошибки новичков

**`throw ex` вместо `throw`.** Симптом: в логе нет исходного места ошибки.
Причина: новый бросок обнуляет трассу. Исправление: пишите `throw;`.

**Перехват `Exception` без действий.** Симптом: ошибка исчезает, программа
продолжает работу в неверном состоянии. Причина: слишком общий `catch`.
Исправление: ловите конкретные типы или пробрасывайте дальше.

**`Dispose` без флага.** Симптом: повторное освобождение падает. Причина:
`Dispose()` вызван дважды, например через `using` и вручную. Исправление:
добавьте `_disposed` и проверку.

**Финализатор без `SuppressFinalize`.** Симптом: объект живёт дольше нужного.
Причина: финализатор остаётся в очереди после `Dispose`. Исправление:
вызовите `GC.SuppressFinalize(this)`.

**Исключение в горячем цикле.** Симптом: профиль показывает затраты на
`throw`. Причина: ошибка ожидаема и повторяется. Исправление: примените
`TryParse` или `TryGetValue`.

## Практика

### Задание 1. Порядок finally и Dispose

**Цель:** проверить порядок освобождения при исключении.

**Условие:** объявите класс `Marker` с `Dispose`, который печатает имя.
Внутри `try` создайте маркер через `using var`. Затем бросьте исключение.
Снаружи поставьте `catch` и `finally` с печатью.

**Критерии приёмки:**

- `Dispose` печатается до `catch`;
- `finally` печатается последним;
- программа завершается с кодом 0.

**Подсказка:** `using var` внутри `try` освобождает ресурс при выходе из
блока `try`.

<details>
<summary>Решение</summary>

```csharp
try
{
    using var marker = new Marker("M");
    throw new InvalidOperationException("сбой");
}
catch (InvalidOperationException ex)
{
    Console.WriteLine($"catch: {ex.Message}");
}
finally
{
    Console.WriteLine("finally");
}

sealed class Marker : IDisposable
{
    private readonly string _name;

    public Marker(string name) => _name = name;

    public void Dispose() => Console.WriteLine($"Dispose {_name}");
}
```

`Dispose` выполняется при раскрутке стека, до внешнего `catch`.

</details>

### Задание 2. Фильтр по коду ошибки

**Цель:** выбрать обработчик через `when`.

**Условие:** метод `Fail(int code)` бросает `InvalidOperationException` с
сообщением `код N`. Перехватите код 404 отдельным фильтром. Напечатайте
`не найдено`. Для остальных кодов напечатайте `другая ошибка`.

**Критерии приёмки:**

- для кода 404 выводится `не найдено`;
- для кода 500 выводится `другая ошибка`;
- программа завершается с кодом 0.

**Подсказка:** фильтр проверяет `ex.Message.Contains("404")`.

<details>
<summary>Решение</summary>

```csharp
Handle(404);
Handle(500);

static void Handle(int code)
{
    try
    {
        Fail(code);
    }
    catch (InvalidOperationException ex) when (ex.Message.Contains("404"))
    {
        Console.WriteLine("не найдено");
    }
    catch (InvalidOperationException)
    {
        Console.WriteLine("другая ошибка");
    }
}

static void Fail(int code) => throw new InvalidOperationException($"код {code}");
```

Первый подходящий фильтр забирает исключение, второй `catch` получает
остальные коды.

</details>

### Задание 3. Правильный IDisposable

**Цель:** реализовать шаблон с флагом и `SuppressFinalize`.

**Условие:** класс `Connection` реализует `IDisposable` и владеет строкой
`_state`. `Dispose()` переводит состояние в `closed` и вызывает
`GC.SuppressFinalize`. Повторный вызов не меняет состояние. Выведите
состояние после двух вызовов.

**Критерии приёмки:**

- после `using` состояние равно `closed`;
- второй `Dispose` не бросает исключение;
- счётчик освобождений равен `2`.

**Подсказка:** увеличивайте счётчик в публичном `Dispose`. Работу выполняйте
под флагом.

<details>
<summary>Решение</summary>

```csharp
var connection = new Connection();
using (connection)
{
    Console.WriteLine(connection.State);
}

connection.Dispose();
Console.WriteLine($"состояние: {connection.State}, вызовов: {connection.DisposeCalls}");

sealed class Connection : IDisposable
{
    private bool _disposed;

    public string State { get; private set; } = "open";
    public int DisposeCalls { get; private set; }

    public void Dispose()
    {
        DisposeCalls++;
        if (_disposed)
        {
            return;
        }

        State = "closed";
        _disposed = true;
        GC.SuppressFinalize(this);
    }
}
```

Флаг защищает состояние, счётчик фиксирует каждый вызов.

</details>

## Вопросы для самопроверки

1. Почему `catch (Exception)` ставят последним?
2. Чем фильтр `when` отличается от проверки внутри `catch`?
3. Почему `throw ex` теряет исходную трассу?
4. Когда `finally` не выполняется?
5. Зачем `Dispose()` вызывает `GC.SuppressFinalize(this)`?

## Что дальше

- [Глава 10. Сборка мусора](../part-5-concurrency/10-gc.md) объясняет очередь
  финализации и время жизни объектов.
- [Глава 8. LINQ, итераторы, отложенное выполнение](../part-3-generics-data/08-linq-iterators.md)
  показывает `Dispose` внутри `foreach`.
- [Глава 6. Интерфейсы, делегаты, события](../part-2-object-model/06-interfaces-delegates-events.md)
  разбирает `IDisposable` как интерфейс.

## Источники

- [Exceptions and exception handling](https://learn.microsoft.com/dotnet/csharp/fundamentals/exceptions/)
  — обзор механизма и рекомендации.
- [Exception-handling statements](https://learn.microsoft.com/dotnet/csharp/language-reference/statements/exception-handling-statements)
  — синтаксис `try`, `catch`, `finally`, `when`.
- [Implement a Dispose method](https://learn.microsoft.com/dotnet/standard/garbage-collection/implementing-dispose)
  — шаблон освобождения и финализатор.
- [IDisposable](https://learn.microsoft.com/dotnet/api/system.idisposable)
  — контракт синхронного освобождения.
- [IAsyncDisposable](https://learn.microsoft.com/dotnet/api/system.iasyncdisposable)
  — асинхронное освобождение и `await using`.
- [ExceptionDispatchInfo](https://learn.microsoft.com/dotnet/api/system.runtime.exceptionservices.exceptiondispatchinfo)
  — сохранение трассы при повторном броске.
- [SafeHandle](https://learn.microsoft.com/dotnet/api/system.runtime.interopservices.safehandle)
  — обёртка неуправляемых дескрипторов.
