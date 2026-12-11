# Глава 12. async/await под капотом

> **Что вы изучите:** как компилятор превращает `async`-метод в конечный
> автомат. Где живёт состояние и когда выполняется продолжение. Как
> `ConfigureAwait`, `SynchronizationContext` и отмена меняют поведение.
>
> **Уровень:** 🟡 продвинутый
>
> **Время:** примерно 90 минут

## Зачем это нужно

`async`/`await` выглядит как обычный последовательный код. На деле метод
разбивается на части. При первом незавершённом `await` метод возвращает
управление вызывающему. Продолжение выполняется позже, когда операция
завершится.

Без понимания схемы трудно объяснить три вещи. Почему после `await` код
работает на другом потоке. Почему `.Result` блокирует программу. Почему
исключение из `async void` пропадает.

Глава показывает сгенерированные поля и состояния автомата. Примеры
печатают порядок продолжений и поведение контекста. Все выводы
детерминированы.

## Теория

### async и await

Метод с модификатором `async` может содержать `await`. Компилятор строит
конечный автомат. Метод возвращает `Task`, `Task<T>`, `ValueTask` или
`ValueTask<T>`. Тип `void` допустим только для обработчиков событий.

```csharp
async Task<int> LoadAsync()
{
    int value = await ReadValueAsync();
    return value * 2;
}
```

При вызове метод выполняется синхронно до первого незавершённого `await`.
Затем он возвращает задачу вызывающему. Остальная часть станет
продолжением задачи. `await` подписывается на завершение и возобновляет
метод.

Если задача уже завершена, `await` не приостанавливает метод. Продолжение
выполняется синхронно в том же потоке. Это важная оптимизация: быстрый путь
не создаёт дополнительный переход.

`await` не создаёт поток. Он освобождает поток на время ожидания. Работу
после ожидания выполняет тот, кто завершил задачу, или пул потоков.

### Task и ValueTask

`Task` — ссылочный тип. Он хранит состояние, результат и исключение.
`ValueTask` — значимый тип. Он хранит результат или ссылку на задачу.

| Свойство | `Task` | `ValueTask` |
|---|---|---|
| Тип | класс | структура |
| Повторное ожидание | безопасно | запрещено |
| Хранение в поле | безопасно | опасно |
| Когда применять | по умолчанию | частая синхронная выдача |

`ValueTask` нельзя ожидать дважды, читать до завершения или передавать в
`Task.WhenAll`. Применяйте его после измерения.

### Конечный автомат

Компилятор создаёт вложенный тип автомата и метод запуска. Метод запуска
создаёт автомат и вызывает `Start`. Построитель запускает `MoveNext`,
который содержит код метода.

Сгенерированный код выглядит так. Имена с угловыми скобками компилятор
делает невыразимыми, поэтому фрагмент не компилируется как есть.

```csharp
[AsyncStateMachine(typeof(<LoadAsync>d__0))]
private static Task<int> LoadAsync()
{
    <LoadAsync>d__0 stateMachine;
    stateMachine.<>t__builder = AsyncTaskMethodBuilder<int>.Create();
    stateMachine.<>1__state = -1;
    stateMachine.<>t__builder.Start(ref stateMachine);
    return stateMachine.<>t__builder.Task;
}
```

Поля автомата хранят состояние, построитель, ожидатели и поднятые
переменные. Поднятая переменная — локальная переменная, которая должна
пережить приостановку. В отладочной сборке для метода с двумя `await` поля
такие.

| Поле | Назначение |
|---|---|
| `<>1__state` | номер состояния |
| `<>t__builder` | `AsyncTaskMethodBuilder<T>` |
| `<value>5__1` | поднятая локальная переменная |
| `<>u__1` | ожидатель первого `await` |
| `<>u__2` | ожидатель второго `await` |

В Release компилятор создаёт автомат структурой, в Debug — классом для
отладчика. Это проверено на .NET 10.

`MoveNext` начинается с перехода по состоянию. При первом вызове он
выполняет код до `await`, сохраняет ожидатель и вызывает
`AwaitUnsafeOnCompleted`. Повторный вызов продолжает с сохранённого места.

`AsyncTaskMethodBuilder` создаёт задачу и вызывает `SetResult` или
`SetException`. Исключение сохраняется в задаче, его получает тот, кто
ожидает.

### Порядок продолжений

Продолжение выполняется после завершения задачи. Вызывающий код получает
управление раньше.

<!-- runnable -->
```csharp
using System;
using System.Threading.Tasks;

var gate = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);

async Task RunAsync()
{
    Console.WriteLine("1: начало метода");
    await gate.Task;
    Console.WriteLine("3: продолжение после await");
}

Task task = RunAsync();
Console.WriteLine("2: управление вернулось в Main");
gate.SetResult();
await task;
Console.WriteLine("4: Main после ожидания задачи");
```

```text
1: начало метода
2: управление вернулось в Main
3: продолжение после await
4: Main после ожидания задачи
```

Метод возвращает задачу на `await`. Продолжение выполняется после
`SetResult`.

### SynchronizationContext и ConfigureAwait

`SynchronizationContext` задаёт место выполнения продолжений. В консоли он
равен `null`. В Windows Forms и WPF он возвращает работу в поток
интерфейса. В ASP.NET Core его нет по умолчанию.

`await` захватывает текущий контекст. Продолжение отправляется через
`Post`. Метод `ConfigureAwait(false)` отключает захват. Тогда продолжение
выполняется в пуле потоков.

Пример создаёт однопоточный контекст. Первый `await` сохраняет контекст.
Второй `await` использует `ConfigureAwait(false)`.

<!-- runnable -->
```csharp
using System;
using System.Collections.Generic;
using System.Threading;
using System.Threading.Tasks;

var context = new SingleThreadContext();
SynchronizationContext.SetSynchronizationContext(context);

var captureGate = new TaskCompletionSource();
Task withCapture = CaptureAsync(captureGate);
_ = Task.Run(() => captureGate.SetResult());
while (!withCapture.IsCompleted)
{
    context.RunPending();
}

var noCaptureGate = new TaskCompletionSource();
Task withoutCapture = NoCaptureAsync(noCaptureGate);
_ = Task.Run(() => noCaptureGate.SetResult());
withoutCapture.Wait();
SynchronizationContext.SetSynchronizationContext(null);

Console.WriteLine($"захват контекста завершён: {withCapture.IsCompleted}");
Console.WriteLine($"пропуск контекста завершён: {withoutCapture.IsCompleted}");

async Task CaptureAsync(TaskCompletionSource gate)
{
    await gate.Task;
    bool same = ReferenceEquals(SynchronizationContext.Current, context);
    Console.WriteLine($"продолжение в исходном контексте: {same}");
}

async Task NoCaptureAsync(TaskCompletionSource gate)
{
    await gate.Task.ConfigureAwait(false);
    Console.WriteLine($"контекст отсутствует: {SynchronizationContext.Current is null}");
}

sealed class SingleThreadContext : SynchronizationContext
{
    private readonly Queue<(SendOrPostCallback Callback, object? State)> _queue = new();

    public override void Post(SendOrPostCallback d, object? state)
    {
        _queue.Enqueue((d, state));
    }

    public void RunPending()
    {
        while (_queue.Count > 0)
        {
            (SendOrPostCallback Callback, object? State) item = _queue.Dequeue();
            item.Callback(item.State);
        }
    }
}
```

```text
продолжение в исходном контексте: True
контекст отсутствует: True
захват контекста завершён: True
пропуск контекста завершён: True
```

Первый метод вернулся в исходный контекст, второй продолжился без него.
`ConfigureAwait(false)` меняет только место выполнения.

В библиотечном коде применяйте `ConfigureAwait(false)`. В коде интерфейса
не отключайте контекст без нужды.

`ConfigureAwait` не влияет на `ExecutionContext`. Поток `ExecutionContext`
переносит `AsyncLocal<T>` и данные безопасности.

### async void

`async void` не возвращает задачу. Вызывающий не может ожидать завершение
и поймать исключение. Ошибка уходит в `SynchronizationContext` или в пул
потоков и завершает процесс.

`async void` допустим только для обработчиков событий. Для остальных
случаев применяйте `async Task`. Пример перехватывает исключение в
пользовательском контексте.

<!-- runnable -->
```csharp
using System;
using System.Collections.Generic;
using System.Threading;
using System.Threading.Tasks;

var context = new CatchingContext();
SynchronizationContext.SetSynchronizationContext(context);

FireAndForget();
context.RunPending();
SynchronizationContext.SetSynchronizationContext(null);

Console.WriteLine($"перехвачено контекстом: {context.Error?.GetType().Name}");
Console.WriteLine($"исключений: {context.ErrorCount}");

async void FireAndForget()
{
    await Task.Yield();
    throw new InvalidOperationException("сбой в async void");
}

sealed class CatchingContext : SynchronizationContext
{
    private readonly Queue<(SendOrPostCallback Callback, object? State)> _queue = new();

    public Exception? Error { get; private set; }

    public int ErrorCount { get; private set; }

    public override void Post(SendOrPostCallback d, object? state)
    {
        _queue.Enqueue((d, state));
    }

    public void RunPending()
    {
        while (_queue.Count > 0)
        {
            (SendOrPostCallback Callback, object? State) item = _queue.Dequeue();
            try
            {
                item.Callback(item.State);
            }
            catch (Exception error)
            {
                Error = error;
                ErrorCount++;
            }
        }
    }
}
```

```text
перехвачено контекстом: InvalidOperationException
исключений: 1
```

Контекст получил исключение и сохранил его. Без контекста процесс
завершился бы с ошибкой.

### Синхронное ожидание асинхронного кода

`.Result` и `.Wait()` блокируют поток. В приложении с однопоточным
контекстом поток ждёт задачу, а задача ждёт поток для продолжения.

Исправление одно: применяйте `await` по всей цепочке вызовов. Если
синхронный код неизбежен, вынесите вызов через `Task.Run`. Но лучше
сделать асинхронным весь путь.

### TaskScheduler и параметры создания

`TaskScheduler` решает, где выполнять задачу. `TaskScheduler.Default`
использует пул потоков. `TaskScheduler.FromCurrentSynchronizationContext`
возвращает работу в текущий контекст.

| `TaskCreationOptions` | Значение |
|---|---|
| `LongRunning` | отдельный поток вместо пула |
| `RunContinuationsAsynchronously` | продолжения не выполняются внутри `SetResult` |

`RunContinuationsAsynchronously` не выполняет продолжения на потоке
завершения. Его полезно добавлять в `TaskCompletionSource`.

### Асинхронные потоки

`IAsyncEnumerable<T>` выдаёт элементы асинхронно. Метод с `yield return`
и `await` создаёт асинхронный итератор.

<!-- runnable -->
```csharp
using System;
using System.Collections.Generic;
using System.Threading.Tasks;

int count = 0;
int sum = 0;

await foreach (int value in NumbersAsync(4))
{
    count++;
    sum += value;
}

Console.WriteLine($"элементов: {count}");
Console.WriteLine($"сумма: {sum}");

static async IAsyncEnumerable<int> NumbersAsync(int limit)
{
    for (int value = 1; value <= limit; value++)
    {
        await Task.Yield();
        yield return value;
    }
}
```

```text
элементов: 4
сумма: 10
```

`await foreach` освобождает поток между элементами. Атрибут
`[EnumeratorCancellation]` передаёт токен в итератор. `Task.WhenEach`
перечисляет задачи по мере завершения.

### Отмена и таймауты

Отмена передаётся через `CancellationToken`. Отмена до вызова `Task.Delay`
возвращает задачу с состоянием `Canceled`.

<!-- runnable -->
```csharp
using System;
using System.Threading;
using System.Threading.Tasks;

using var cts = new CancellationTokenSource();
cts.Cancel();

Console.WriteLine($"токен отменён до ожидания: {cts.IsCancellationRequested}");

try
{
    await Task.Delay(Timeout.InfiniteTimeSpan, cts.Token);
}
catch (OperationCanceledException)
{
    Console.WriteLine("ожидание прервано: True");
}
```

```text
токен отменён до ожидания: True
ожидание прервано: True
```

Таймаут строят через `CancelAfter`. После таймаута отменяйте операцию, а
не только ожидание.

## Под капотом

### Атрибут и метод запуска

Компилятор помечает метод атрибутом `AsyncStateMachineAttribute`. Атрибут
хранит тип автомата.

Метод запуска не выполняет тело. Он создаёт автомат, задаёт состояние `-1`
и вызывает `Start`, который запускает `MoveNext`.

```mermaid
sequenceDiagram
    participant Caller as Вызывающий код
    participant Method as Метод async
    participant Pool as Пул потоков
    Caller->>Method: вызов
    Method->>Method: код до await
    Method-->>Caller: возврат Task
    Note over Method: состояние и ожидатель сохранены
    Pool->>Method: MoveNext после завершения
    Method->>Method: продолжение с сохранённого места
    Method-->>Pool: SetResult
```

### Состояния и переходы

`MoveNext` устроен как `switch` по номеру состояния. Перед приостановкой
автомат записывает номер точки и ожидатель.

| Состояние | Момент |
|---|---|
| `-1` | до запуска или выполняется |
| `0` | приостановка на первом `await` |
| `1` | приостановка на втором `await` |
| `-2` | завершено |

При завершении построитель вызывает `SetResult` или `SetException`.
Состояние становится `-2`.

### Стоимость async

Асинхронный метод без приостановки не создаёт переход между потоками.
Структура автомата остаётся на стеке. Для `Task` построитель может
вернуть завершённую задачу из кэша.

При приостановке автомат должен пережить возврат из метода. Компилятор
поднимает структуру в кучу, поэтому каждый `await` дороже обычного вызова.

`ValueTask` снижает стоимость синхронного завершения: он не создаёт
объект задачи, если результат уже известен.

`PoolingAsyncValueTaskMethodBuilder` переиспользует автоматы. Атрибут
`[AsyncMethodBuilder]` выбирает построитель. Применяйте пулинг после
измерения.

### ConfigureAwait и ExecutionContext

`await` захватывает `SynchronizationContext.Current` и `TaskScheduler.Current`.
`ConfigureAwait(false)` запрещает захват обоих. `ExecutionContext`
захватывается всегда.

`ExecutionContext` содержит `AsyncLocal<T>` и данные безопасности. Среда
восстанавливает его вокруг продолжения, поэтому `AsyncLocal` виден после
`await`.

В ASP.NET Core `SynchronizationContext` отсутствует. `ConfigureAwait(false)`
там не влияет на взаимные блокировки, но экономит захват контекста.

## Сравнение с Go и C++

| Свойство | Go | C# | C++20 |
|---|---|---|---|
| Асинхронность | горутины | `async`/`await` | корутины |
| Приостановка | блокирующий вызов | `await` | `co_await` |
| Планировщик | среда выполнения | пул и контекст | задаёт автор |
| Отмена | `context.Context` | `CancellationToken` | вручную |
| Состояние | стек горутины | поля автомата | объект обещания |
| Исключения | паника | задача и `await` | зависит от кода |

В Go асинхронность не нужна. Горутина блокируется, а планировщик
переключает потоки. Код остаётся последовательным.

В C# `await` освобождает поток, а состояние хранится в автомате. Это
дешевле потока, но дороже обычного вызова.

## Ошибки новичков

1. `async void` вместо `async Task`.
   Причина: вызывающий не может ожидать задачу и поймать исключение.
   Исправление: возвращайте `Task`, кроме обработчиков событий.

2. `.Result` или `.Wait()` в асинхронном коде.
   Причина: поток блокируется и может ждать собственное продолжение.
   Исправление: применяйте `await`.

3. `ConfigureAwait(false)` в коде интерфейса.
   Причина: продолжение уходит из потока интерфейса.
   Исправление: отключайте контекст только в библиотеках.

4. Повторное ожидание `ValueTask`.
   Причина: значение можно потребить один раз.
   Исправление: преобразуйте в `Task` через `AsTask()` или не храните.

5. Забытая передача токена.
   Причина: отмена не доходит до вложенных операций.
   Исправление: передавайте токен по всей цепочке.


## Практика

### Задание 1. Порядок продолжений

**Цель:** увидеть, когда выполняется код после `await`.

**Условие:** метод печатает строку до `await` и после. `Main` печатает
строку между вызовом и завершением источника. Напечатайте четыре строки в
порядке выполнения.

**Критерии приёмки:**

- первой печатается строка начала метода;
- второй печатается строка `Main`;
- третьей печатается строка после `await`;
- четвёртой печатается строка после ожидания задачи.

**Подсказка:** завершайте `TaskCompletionSource` после второй строки.

<details>
<summary>Решение</summary>

```csharp
var gate = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);

async Task RunAsync()
{
    Console.WriteLine("1");
    await gate.Task;
    Console.WriteLine("3");
}

Task task = RunAsync();
Console.WriteLine("2");
gate.SetResult();
await task;
Console.WriteLine("4");
```

Метод возвращает задачу на `await`. Продолжение выполняется после
`SetResult`.

</details>

### Задание 2. Отмена ожидания

**Цель:** получить `OperationCanceledException` от `Task.Delay`.

**Условие:** создайте источник отмены и отмените его до ожидания. Вызовите
`Task.Delay` с бесконечным временем и токеном. Перехватите исключение и
напечатайте две строки.

**Критерии приёмки:**

- первая строка сообщает, что токен отменён;
- вторая строка сообщает, что ожидание прервано;
- программа завершается с кодом 0.

**Подсказка:** `Task.Delay(Timeout.InfiniteTimeSpan, token)` завершается
отменой сразу.

<details>
<summary>Решение</summary>

```csharp
using var cts = new CancellationTokenSource();
cts.Cancel();
Console.WriteLine(cts.IsCancellationRequested);

try
{
    await Task.Delay(Timeout.InfiniteTimeSpan, cts.Token);
}
catch (OperationCanceledException)
{
    Console.WriteLine("ожидание прервано");
}
```

Отменённый токен возвращает задачу в состоянии `Canceled`. `await` бросает
`OperationCanceledException`.

</details>

### Задание 3. Асинхронный итератор с отменой

**Цель:** прекратить перечисление и передать токен в итератор.

**Условие:** реализуйте `IAsyncEnumerable<int>` с атрибутом
`[EnumeratorCancellation]`. Выдайте числа от 1 до 5. Прервите `await foreach`
после двух элементов. Напечатайте число элементов и сумму.

**Критерии приёмки:**

- число элементов равно `2`;
- сумма равна `3`;
- итератор получает токен отмены;
- программа завершается с кодом 0.

**Подсказка:** примените `break` после второго элемента.

<details>
<summary>Решение</summary>

```csharp
using System.Collections.Generic;
using System.Threading;
using System.Threading.Tasks;

int count = 0;
int sum = 0;

await foreach (int value in NumbersAsync(5).WithCancellation(CancellationToken.None))
{
    count++;
    sum += value;
    if (count == 2)
    {
        break;
    }
}

Console.WriteLine($"элементов: {count}, сумма: {sum}");

static async IAsyncEnumerable<int> NumbersAsync(
    int limit,
    [EnumeratorCancellation] CancellationToken token = default)
{
    for (int value = 1; value <= limit; value++)
    {
        token.ThrowIfCancellationRequested();
        await Task.Yield();
        yield return value;
    }
}
```

`break` прекращает перечисление. `finally` итератора освобождает ресурсы.
Атрибут связывает токен из `WithCancellation` с параметром итератора.

</details>

## Вопросы для самопроверки

1. Почему `await` не создаёт поток?
2. Что хранит поле `<>1__state`?
3. Чем состояние `-1` отличается от состояния `-2`?
4. Зачем библиотечному коду `ConfigureAwait(false)`?
5. Почему исключение из `async void` может завершить процесс?

## Что дальше

- [Глава 13. Сборки, NuGet, устройство библиотек](../part-6-ecosystem/13-assemblies-nuget.md)
  объясняет метаданные и атрибуты, включая `AsyncStateMachineAttribute`.
- [Глава 11. Потоки, задачи, синхронизация](../part-5-concurrency/11-threads-tasks.md)
  разбирает пул потоков и примитивы синхронизации.
- [Глава 10. Сборка мусора](../part-5-concurrency/10-gc.md) объясняет
  аллокации автоматов и задач.

## Источники

- [Asynchronous programming with async and await](https://learn.microsoft.com/dotnet/csharp/asynchronous-programming/)
  — основы и рекомендации.
- [Async return types](https://learn.microsoft.com/dotnet/csharp/asynchronous-programming/async-return-types)
  — `Task`, `ValueTask`, `async void`.
- [Task-based asynchronous pattern](https://learn.microsoft.com/dotnet/standard/asynchronous-programming-patterns/task-based-asynchronous-pattern-tap)
  — задачи и продолжения.
- [AsyncTaskMethodBuilder](https://learn.microsoft.com/dotnet/api/system.runtime.compilerservices.asynctaskmethodbuilder)
  — методы построителя.
- [Generated async method shape](https://learn.microsoft.com/dotnet/csharp/language-reference/language-specification/classes)
  — пример сгенерированного метода в спецификации C#.
- [How Async/Await Really Works](https://devblogs.microsoft.com/dotnet/how-async-await-really-works/)
  — устройство автомата и история механизма.
- [IAsyncEnumerable<T>](https://learn.microsoft.com/dotnet/api/system.collections.generic.iasyncenumerable-1)
  — асинхронные потоки и `await foreach`.
- [ValueTask](https://learn.microsoft.com/dotnet/api/system.threading.tasks.valuetask-1)
  — ограничения и правила применения.
- [Async/Await best practices](https://learn.microsoft.com/archive/msdn-magazine/2013/march/async-await-best-practices-in-asynchronous-programming)
  — `async void` и синхронное ожидание.
- [Memory model](https://github.com/dotnet/runtime/blob/main/docs/design/specs/Memory-model.md)
  — порядок операций и `ExecutionContext`.
