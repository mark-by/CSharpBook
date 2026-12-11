# Глава 11. Потоки, задачи, синхронизация

> **Что вы изучите:** чем `Thread` отличается от `Task` и пула потоков. Как
> отменять операции и ограничивать параллелизм. Как устроены блокировки и
> модель памяти .NET.
>
> **Уровень:** 🟡 продвинутый
>
> **Время:** примерно 95 минут

## Зачем это нужно

В Go параллелизм строится на горутинах и каналах. Горутина дешёвая, а
планировщик сам распределяет её по потокам. В C# единица работы — задача
`Task`. Задача описывает будущий результат, а не поток. Исполнитель берёт
задачу из очереди пула.

Код на Go можно писать с блокирующими вызовами. Код на C# в ASP.NET Core
должен быть асинхронным. Блокировка потока пула снижает пропускную
способность. Неверная синхронизация даёт потерянные обновления.
Глава показывает примитивы синхронизации и правила выбора.

## Теория

### Thread

`Thread` — это поток операционной системы. Метод `Start()` запускает поток,
`Join()` ждёт завершения.

Потоки делятся на основные и фоновые. Свойство `IsBackground` задаёт вид.
Процесс живёт, пока есть основные потоки. Поток пула всегда фоновый.

Создавайте поток для долгой блокирующей операции. Для коротких задач
применяйте пул.

### ThreadPool

`ThreadPool` — общий пул рабочих потоков процесса. `Task.Run` ставит
работу в очередь пула.

Пул добавляет потоки постепенно. Алгоритм hill climbing ищет число потоков
с максимальной пропускной способностью. Блокировка потока пула создаёт
голодание: все потоки ждут, а очередь растёт. Метод `ThreadPool.SetMinThreads`
помогает в редких случаях. Не повышайте минимум без измерений.

### Task и Task.Run

`Task` представляет завершение операции. У задачи есть состояние, результат
и исключение. Задача может выполняться на потоке пула, на потоке
ввода-вывода или вообще без потока.

| Состояние `TaskStatus` | Значение |
|---|---|
| `WaitingForActivation` | задача ждёт запуска или продолжения |
| `WaitingToRun` | задача поставлена в очередь |
| `Running` | делегат выполняется |
| `RanToCompletion` | задача завершилась успешно |
| `Faulted` | задача завершилась исключением |
| `Canceled` | задача отменена |

`Task.Run` ставит делегат в пул и возвращает `Task` или `Task<T>`.

`TaskCompletionSource<T>` создаёт задачу вручную. Издатель вызывает
`SetResult`, `SetException` или `SetCanceled`. Потребитель ожидает задачу.
Так оборачивают события и старые асинхронные API.

`Task.WhenAll` ждёт все задачи. `Task.WhenAny` возвращает первую
завершившуюся. `Task.WhenEach` перечисляет задачи по мере завершения.

### Отмена

Отмена в .NET кооперативная. `CancellationTokenSource` создаёт токен.
Метод проверяет `IsCancellationRequested` или вызывает
`ThrowIfCancellationRequested`. Сам токен работу не останавливает.

Пример отменяет набор ожиданий. Токен отменён до вызова `WhenAll`.

<!-- runnable -->
```csharp
using System;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;

using var cts = new CancellationTokenSource();
Task[] tasks = Enumerable.Range(0, 3)
    .Select(_ => Task.Delay(Timeout.InfiniteTimeSpan, cts.Token))
    .ToArray();

cts.Cancel();

try
{
    await Task.WhenAll(tasks);
}
catch (OperationCanceledException)
{
    Console.WriteLine("WhenAll завершился отменой: True");
}

Console.WriteLine($"все задачи отменены: {tasks.All(task => task.IsCanceled)}");
```

```text
WhenAll завершился отменой: True
все задачи отменены: True
```

`CancelAfter` задаёт таймаут. `CreateLinkedTokenSource` объединяет несколько
токенов. Отмена одного источника отменяет связанный токен. Всегда
освобождайте `CancellationTokenSource` через `using`.

Отмена до запуска переводит задачу в состояние `Canceled`. Отмена во время
работы зависит от кода метода. Проверяйте токен в циклах.

### Обзор примитивов

| Примитив | Назначение | Асинхронный |
|---|---|---|
| `lock` | взаимное исключение | нет |
| `Monitor` | то же, с `TryEnter` и ожиданием | нет |
| `Interlocked` | атомарные операции | не нужен |
| `SemaphoreSlim` | ограничение числа входов | да, `WaitAsync` |
| `Mutex` | межпроцессная блокировка | нет |
| `ReaderWriterLockSlim` | много читателей, один писатель | нет |
| `ManualResetEventSlim` | сигнал группе потоков | нет |
| `Barrier` | синхронизация фаз | нет |

Для защиты секции применяйте `lock`, для обмена данными `Channel<T>`.

### lock и Monitor

Оператор `lock` входит в критическую секцию и выходит из неё. Выход
происходит и при исключении. Компилятор строит `try`/`finally` вокруг
`Monitor.Enter` и `Monitor.Exit`.

`Monitor` поддерживает повторный вход. Поток может взять тот же замок
несколько раз. Счётчик входов хранится в блоке синхронизации. Выход должен
произойти столько же раз.

Не блокируйте на `this`. Внешний код может взять тот же объект. Не
блокируйте на `typeof(T)`: такой замок общий для всего процесса. Не
блокируйте на строке: строки интернируются. Создайте отдельное поле
`private readonly object`.

В .NET 9 появился тип `System.Threading.Lock`. Оператор `lock` распознаёт
его и вызывает `EnterScope`. Такой замок дешевле `Monitor`. Тип поля должен
быть точно `Lock`, иначе компилятор снова применит `Monitor`.

### Interlocked

`Interlocked` выполняет атомарные операции над полем. Методы `Increment`
и `CompareExchange` не требуют замка и работают как полный барьер памяти.

Потерянное обновление возникает при чтении, изменении и записи без
атомарности. Два потока читают одно значение. Оба записывают результат
`значение + 1`. Одно обновление теряется. Пример воспроизводит гонку
детерминированно: барьер удерживает оба потока после чтения.

<!-- runnable -->
```csharp
using System;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;

int counter = 0;
using (var barrier = new Barrier(2))
{
    void Race()
    {
        int value = counter;
        barrier.SignalAndWait();
        counter = value + 1;
    }

    var first = new Thread(Race);
    var second = new Thread(Race);
    first.Start();
    second.Start();
    first.Join();
    second.Join();
}

Console.WriteLine($"без синхронизации: {counter}");

counter = 0;
void Safe()
{
    for (int i = 0; i < 10_000; i++)
    {
        Interlocked.Increment(ref counter);
    }
}

Task[] workers = Enumerable.Range(0, 2).Select(_ => Task.Run(Safe)).ToArray();
await Task.WhenAll(workers);
Console.WriteLine($"с Interlocked: {counter}");
```

```text
без синхронизации: 1
с Interlocked: 20000
```

Барьер гарантирует порядок: оба потока читают ноль до записи. Без барьера
результат зависел бы от планировщика. `Interlocked.Increment` исключает
потерю обновлений.

### SemaphoreSlim

`SemaphoreSlim` ограничивает число одновременных входов. Счётчик задаёт
предел. `Wait` уменьшает счётчик, `Release` увеличивает. Метод `WaitAsync`
не блокирует поток.

```csharp
using var limiter = new SemaphoreSlim(4);
await limiter.WaitAsync(token);
try
{
    await ProcessAsync();
}
finally
{
    limiter.Release();
}
```

Освобождайте семафор в `finally`. Иначе счётчик уменьшится навсегда.
Пример запускает восемь задач с пределом два.

<!-- runnable -->
```csharp
using System;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;

using var semaphore = new SemaphoreSlim(2, 2);
int active = 0;
bool exceeded = false;

async Task WorkAsync()
{
    await semaphore.WaitAsync();
    try
    {
        int now = Interlocked.Increment(ref active);
        if (now > 2)
        {
            Volatile.Write(ref exceeded, true);
        }

        await Task.Yield();
    }
    finally
    {
        Interlocked.Decrement(ref active);
        semaphore.Release();
    }
}

Task[] tasks = Enumerable.Range(0, 8).Select(_ => WorkAsync()).ToArray();
await Task.WhenAll(tasks);
Console.WriteLine($"задач выполнено: {tasks.Length}");
Console.WriteLine($"предел 2 не превышен: {!Volatile.Read(ref exceeded)}");
```

```text
задач выполнено: 8
предел 2 не превышен: True
```

Задачи ждут входа асинхронно. Поток пула не блокируется на время ожидания.
Именно поэтому в асинхронном коде применяют `SemaphoreSlim`, а не `Semaphore`.

### Mutex

`Mutex` — системная блокировка. Она работает между процессами, если задать
имя. `Mutex` привязан к потоку, а асинхронный код может сменить поток
после `await`. Поэтому `Mutex` в асинхронном коде опасен.

Завершение процесса с захваченным `Mutex` освобождает замок. Следующий
поток получает `AbandonedMutexException`.

### ReaderWriterLockSlim

`ReaderWriterLockSlim` разделяет читателей и писателей. Читатели входят
одновременно, писатель входит один и ждёт читателей.

Замок не поддерживает `await`. Не вызывайте чужой код под замком.

### События и барьеры

`ManualResetEventSlim` работает как ворота. `Set` открывает ворота,
`Reset` закрывает, `Wait` блокирует поток до открытия.

`Barrier` синхронизирует фазы. Каждый участник вызывает `SignalAndWait`.
Барьер освобождает всех, когда приходит последний участник.

### Потокобезопасные коллекции

`ConcurrentDictionary<TKey, TValue>` допускает параллельные чтение и запись.
Метод `GetOrAdd` может вызвать фабрику несколько раз.

`BlockingCollection<T>` добавляет блокирующие операции и ограничение
размера. Коллекция подходит для синхронного конвейера.

`Channel<T>` — асинхронный канал. Писатель вызывает `WriteAsync`, читатель
вызывает `ReadAsync` или `ReadAllAsync`. Канал бывает ограниченным и
неограниченным. Ограниченный канал создаёт обратное давление.

Пример строит конвейер: писатель отправляет числа, читатель считает сумму.

<!-- runnable -->
```csharp
using System;
using System.Threading.Channels;
using System.Threading.Tasks;

var channel = Channel.CreateBounded<int>(new BoundedChannelOptions(2)
{
    SingleWriter = true,
    SingleReader = true,
});

Task producer = Task.Run(async () =>
{
    for (int value = 1; value <= 5; value++)
    {
        await channel.Writer.WriteAsync(value);
    }

    channel.Writer.Complete();
});

Task<int> consumer = Task.Run(async () =>
{
    int sum = 0;
    await foreach (int value in channel.Reader.ReadAllAsync())
    {
        sum += value;
    }

    return sum;
});

await producer;
int total = await consumer;
Console.WriteLine($"сумма: {total}");
Console.WriteLine($"канал завершён: {channel.Reader.Completion.IsCompleted}");
```

```text
сумма: 15
канал завершён: True
```

Ёмкость два заставляет писателя ждать, пока читатель освободит место.
`Complete()` закрывает канал. `ReadAllAsync` завершается после чтения всех
элементов.

### Модель памяти

Модель памяти задаёт порядок видимости записей между потоками. Компилятор
и процессор могут переставлять независимые операции.

`volatile` задаёт барьеры памяти. Чтение получает семантику acquire,
запись — release. Составную операцию `count++` он атомарной не делает.

`Interlocked` задаёт полный барьер. `lock` при входе получает барьер
acquire, при выходе — release. Поэтому запись под замком видна следующему
потоку, который взял тот же замок.

Присваивание ссылки на новый объект безопасно публикует его. Запись ссылки
имеет семантику release относительно полей. Для изменяемых данных после
публикации применяйте `volatile`, `Interlocked` или `lock`.

### Взаимные блокировки

Взаимная блокировка возникает при разном порядке захвата замков. Поток A
держит `L1` и ждёт `L2`, поток B держит `L2` и ждёт `L1`. Оба ждут вечно.

Правила профилактики просты. Захватывайте замки в одном порядке. Не
вызывайте чужой код под замком. Применяйте `TryEnter` с таймаутом.
Уменьшайте число замков.

Голодание отличается от блокировки. Поток не ждёт вечно, но не получает
ресурс: другие потоки постоянно захватывают замок.

`async` внутри `lock` запрещён компилятором. Ошибка CS1996 сообщает:
«Cannot await in the body of a lock statement». Причина в привязке замка к
потоку. После `await` код может продолжиться на другом потоке. Для
асинхронной защиты применяйте `SemaphoreSlim`.

## Под капотом

### Устройство Task

`Task` — объект с полями состояния, результата и исключения. Состояние
хранится в битовых флагах. Продолжения хранятся в списке или в одном
объекте. Задача создаётся один раз и не меняет состояние после завершения.

`Task.Run` создаёт задачу и ставит её в очередь пула. Поток пула вызывает
делегат. При успехе задача вызывает `SetResult`. При исключении она
вызывает `SetException` и сохраняет исключение. `await` затем бросает его
с сохранением трассы.

`TaskCompletionSource` разделяет право завершения и право чтения задачи.
Издатель держит источник, потребитель получает только задачу.

```mermaid
stateDiagram-v2
    [*] --> WaitingToRun: Task.Run
    WaitingToRun --> Running: поток пула взял задачу
    Running --> RanToCompletion: делегат завершился
    Running --> Faulted: исключение
    WaitingToRun --> Canceled: отмена до запуска
    Running --> Canceled: код учел токен
    RanToCompletion --> [*]
    Faulted --> [*]
    Canceled --> [*]
```

Состояние `Canceled` требует отмены через тот же токен. Если код бросил
`OperationCanceledException` с другим токеном, задача станет `Faulted`.

### Monitor и блок синхронизации

У каждого объекта есть заголовок. Первое слово заголовка хранит индекс
блока синхронизации или тонкую блокировку. Тонкая блокировка занимает биты
в заголовке. Она не создаёт отдельный объект.

При конкуренции среда создаёт блок синхронизации. Операция называется
инфляцией замка. После инфляции замок остаётся тяжёлым.

| Состояние замка | Где хранится | Стоимость |
|---|---|---|
| свободен | биты заголовка | минимальная |
| тонкий захват | биты заголовка | атомарная операция |
| инфляция | блок синхронизации | объект и очередь |
| конкуренция | блок синхронизации | парковка потока |

`Monitor.LockContentionCount` считает случаи конкуренции. Рост счётчика
указывает на слишком широкую критическую секцию.

### Пул потоков

Пул хранит глобальную очередь и локальные очереди потоков. Поток сначала
берёт работу из своей очереди. Затем он проверяет глобальную очередь.
Такая схема снижает конкуренцию за общую очередь.

Число потоков регулирует алгоритм hill climbing. Минимум задаёт стартовое
число, максимум ограничивает рост. `ThreadPool.ThreadCount` показывает
текущее число потоков. При долгой блокировке пул добавляет поток с
задержкой. Признак голодания: высокий `threadpool-queue-length` и низкий
`threadpool-completed-items-count`.

### SynchronizationContext

`SynchronizationContext` задаёт планировщик продолжений. В консоли он
равен `null`. В Windows Forms и WPF он возвращает работу в поток
интерфейса. `await` захватывает текущий контекст, а `ConfigureAwait(false)`
отключает захват. Глава 12 разбирает механизм подробно.

## Сравнение с Go и C++

| Свойство | Go | C# | C++ |
|---|---|---|---|
| Единица параллелизма | горутина | задача `Task` | `std::thread` |
| Планировщик | среда выполнения | пул потоков | операционная система |
| Обмен данными | каналы | `Channel<T>` | очередь и мьютекс |
| Отмена | `context.Context` | `CancellationToken` | вручную |
| Замок | `sync.Mutex` | `lock`, `Monitor` | `std::mutex` |
| Асинхронность | блокирующий код | `async`/`await` | корутины C++20 |

Горутина дешевле задачи. Планировщик Go размещает тысячи горутин на
несколько потоков. Задача .NET тоже не равна потоку, но требует объекта.
Каналы Go и `Channel<T>` похожи. Канал Go блокирует горутину, а
`Channel<T>` не блокирует поток. `select` в Go заменяет `Task.WhenAny`.

## Ошибки новичков

1. Чтение и запись общего счётчика без синхронизации.
   Причина: операция `count++` не атомарна.
   Исправление: примените `Interlocked` или `lock`.

2. `async` внутри `lock`.
   Причина: замок привязан к потоку, а продолжение может сменить поток.
   Исправление: вынесите `await` за пределы замка.

3. Блокировка на `this` или на строке.
   Причина: тот же объект могут взять снаружи.
   Исправление: создайте отдельное поле для замка.

4. Захват двух замков в разном порядке.
   Причина: каждый поток ждёт замок другого.
   Исправление: задайте единый порядок захвата.


## Практика

### Задание 1. Потерянное обновление

**Цель:** воспроизвести гонку и исправить её.

**Условие:** два потока увеличивают общий счётчик на единицу. Оба читают
значение до записи. Затем примените `Interlocked.Increment` по 10 000 раз.

**Критерии приёмки:**

- без синхронизации результат равен `1`;
- с `Interlocked` результат равен `20000`;
- программа завершается с кодом 0.

**Подсказка:** используйте `Barrier(2)` между чтением и записью.

<details>
<summary>Решение</summary>

```csharp
using System.Threading;

int counter = 0;
using (var barrier = new Barrier(2))
{
    void Race()
    {
        int value = counter;
        barrier.SignalAndWait();
        counter = value + 1;
    }

    var first = new Thread(Race);
    var second = new Thread(Race);
    first.Start();
    second.Start();
    first.Join();
    second.Join();
}

Console.WriteLine(counter);
```

Барьер фиксирует порядок чтения. Оба потока записывают единицу.
`Interlocked.Increment` заменяет чтение и запись одной атомарной операцией.

</details>

### Задание 2. Ограничить параллелизм

**Цель:** применить `SemaphoreSlim` в асинхронном коде.

**Условие:** запустите восемь задач. Каждая входит в семафор с пределом
два, увеличивает счётчик активных задач и выходит. Проверьте, что счётчик
не превысил два.

**Критерии приёмки:**

- все восемь задач завершаются;
- флаг превышения остаётся `false`;
- программа завершается с кодом 0.

**Подсказка:** `Interlocked.Increment` считает активные задачи.

<details>
<summary>Решение</summary>

```csharp
using System.Threading;

using var semaphore = new SemaphoreSlim(2, 2);
int active = 0;
bool exceeded = false;

async Task WorkAsync()
{
    await semaphore.WaitAsync();
    try
    {
        if (Interlocked.Increment(ref active) > 2)
        {
            Volatile.Write(ref exceeded, true);
        }

        await Task.Yield();
    }
    finally
    {
        Interlocked.Decrement(ref active);
        semaphore.Release();
    }
}

Task[] tasks = Enumerable.Range(0, 8).Select(_ => WorkAsync()).ToArray();
await Task.WhenAll(tasks);
Console.WriteLine($"превышение: {Volatile.Read(ref exceeded)}");
```

Семафор пропускает не больше двух задач. Остальные ждут асинхронно.

</details>

### Задание 3. Два читателя одного канала

**Цель:** разделить работу канала между двумя читателями.

**Условие:** создайте ограниченный канал ёмкостью два. Писатель отправляет
числа от 1 до 5 и закрывает канал. Два читателя суммируют элементы.
Напечатайте сумму и число элементов.

**Критерии приёмки:**

- общая сумма равна `15`;
- число элементов равно `5`;
- программа завершается с кодом 0.

**Подсказка:** задайте `SingleReader = false` и запустите два цикла
`ReadAllAsync`.

<details>
<summary>Решение</summary>

```csharp
using System.Threading.Channels;

var channel = Channel.CreateBounded<int>(new BoundedChannelOptions(2)
{
    SingleReader = false,
});
Task producer = Task.Run(async () =>
{
    for (int value = 1; value <= 5; value++)
    {
        await channel.Writer.WriteAsync(value);
    }

    channel.Writer.Complete();
});

int elements = 0;
async Task<int> ConsumeAsync()
{
    int sum = 0;
    await foreach (int value in channel.Reader.ReadAllAsync())
    {
        sum += value;
        Interlocked.Increment(ref elements);
    }

    return sum;
}

Task<int> first = Task.Run(ConsumeAsync);
Task<int> second = Task.Run(ConsumeAsync);
await producer;
int total = await first + await second;
Console.WriteLine($"сумма: {total}, элементов: {elements}");
```

Читатели делят элементы. Каждый элемент читается один раз.

</details>

## Вопросы для самопроверки

1. Чем задача отличается от потока?
2. Почему блокировка потока пула приводит к голоданию?
3. Что делает барьер записи в модели памяти?
4. Почему `Interlocked` не заменяет `lock` для группы полей?
5. Когда `Task.WhenAny` полезнее `Task.WhenAll`?

## Что дальше

- [Глава 12. async/await под капотом](../part-5-concurrency/12-async-await.md)
  объясняет конечный автомат и `SynchronizationContext`.
- [Глава 10. Сборка мусора](../part-5-concurrency/10-gc.md) разбирает
  заголовок объекта и блок синхронизации.

## Источники

- [The managed thread pool](https://learn.microsoft.com/dotnet/standard/threading/the-managed-thread-pool)
  — пул потоков, минимумы и ограничения.
- [Task-based asynchronous pattern](https://learn.microsoft.com/dotnet/standard/asynchronous-programming-patterns/task-based-asynchronous-pattern-tap)
  — задачи, продолжения и состояния.
- [Task cancellation](https://learn.microsoft.com/dotnet/standard/parallel-programming/task-cancellation)
  — токены и кооперативная отмена.
- [Memory model](https://github.com/dotnet/runtime/blob/main/docs/design/specs/Memory-model.md)
  — порядок операций и барьеры.
- [Overview of synchronization primitives](https://learn.microsoft.com/dotnet/standard/threading/overview-of-synchronization-primitives)
  — таблица примитивов и правила выбора.
- [Channels](https://learn.microsoft.com/dotnet/core/extensions/channels)
  — `Channel<T>` и обратное давление.
- [PortableThreadPool.cs](https://github.com/dotnet/runtime/blob/main/src/libraries/System.Private.CoreLib/src/System/Threading/PortableThreadPool.cs)
  — hill climbing и очереди пула.
- [Task.cs](https://github.com/dotnet/runtime/blob/main/src/libraries/System.Private.CoreLib/src/System/Threading/Tasks/Task.cs)
  — состояние задачи и продолжения.
- [syncblk.h](https://github.com/dotnet/runtime/blob/main/src/coreclr/vm/syncblk.h)
  — тонкие и тяжёлые замки.
