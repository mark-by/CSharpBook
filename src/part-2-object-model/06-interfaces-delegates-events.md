# Глава 6. Интерфейсы, делегаты, события

> **Что вы изучите:** как задать контракт интерфейсом. Чем явная реализация отличается от неявной. Как устроены делегаты, замыкания и события. Как подписка создаёт утечки.
>
> **Уровень:** 🔵 средний
>
> **Время:** примерно 90 минут

## Зачем это нужно

Интерфейс описывает поведение без реализации. Класс берёт на себя обязательства и передаёт их вызывающему коду. Делегат хранит ссылку на метод и заменяет указатель на функцию из C. Событие уведомляет подписчиков об изменении.

Эти три механизма лежат в основе .NET. `List<T>` реализует `IEnumerable<T>`, LINQ принимает делегаты, ASP.NET Core подписывается на события жизненного цикла. Ошибка в подписке оставляет объект в памяти навсегда. Замыкание в горячем цикле добавляет невидимые аллокации. Глава показывает, как это работает и как измерить стоимость.

## Теория

### Интерфейс как контракт

Интерфейс объявляет свойства, методы и события без состояния. Класс реализует интерфейс и обязуется выполнить контракт.

```csharp
interface IReporter
{
    string Name { get; }
    void Report(string message);
}

sealed class ConsoleReporter : IReporter
{
    public string Name => "консоль";
    public void Report(string message) => Console.WriteLine($"[{Name}] {message}");
}
```

Переменная типа интерфейса хранит ссылку на объект любого реализующего класса. Вызов идёт через интерфейс, а не через конкретный тип. Это полиморфизм без наследования.

Интерфейс отличается от абстрактного класса.

| Свойство | Интерфейс | Абстрактный класс |
|---|---|---|
| Состояние | Нет полей экземпляра | Есть поля и конструктор |
| Наследование | Можно реализовать несколько | Только один базовый класс |
| Реализация по умолчанию | Есть с C# 8 | Есть всегда |
| Назначение | Контракт поведения | Общая база иерархии |

### Неявная и явная реализация

Неявная реализация объявляет открытый член с тем же именем. Явная реализация указывает имя интерфейса перед членом.

```csharp
sealed class SilentReporter : IReporter
{
    // Явный член виден только через интерфейс.
    string IReporter.Name => "тихий";
    void IReporter.Report(string message) { }
}
```

Явный член нельзя вызвать через переменную класса. Он нужен при совпадении имён и для скрытия деталей. Проверьте оба вида на запускаемом примере.

<!-- runnable -->
```csharp
using System;
using System.Reflection;

interface IReporter
{
    string Name { get; }
    void Report(string message);
}

class ConsoleReporter : IReporter
{
    public string Name => "консоль";
    public void Report(string message) => Console.WriteLine($"[{Name}] {message}");
}

class SilentReporter : IReporter
{
    // Явная реализация: имена членов содержат имя интерфейса.
    string IReporter.Name => "тихий";
    void IReporter.Report(string message) { }
}

class Program
{
    static void Main()
    {
        IReporter console = new ConsoleReporter();
        IReporter silent = new SilentReporter();

        console.Report("обычная реализация");
        silent.Report("явная реализация, вывода нет");
        Console.WriteLine($"Имя через интерфейс: {silent.Name}");
        // Явные члены не видны через тип класса.
        MethodInfo[] publicMethods = typeof(SilentReporter).GetMethods(BindingFlags.Public | BindingFlags.Instance);
        Console.WriteLine($"Открытых методов класса: {publicMethods.Length}");
        Console.WriteLine($"Report виден как открытый метод: {Array.Exists(publicMethods, m => m.Name == "Report")}");

        InterfaceMapping map = typeof(SilentReporter).GetInterfaceMap(typeof(IReporter));
        foreach (MethodInfo target in map.TargetMethods)
        {
            if (target.Name.EndsWith("Report", StringComparison.Ordinal))
            {
                Console.WriteLine($"Имя явной реализации: {target.Name}");
            }
        }
    }
}
```

```text
[консоль] обычная реализация
Имя через интерфейс: тихий
Открытых методов класса: 4
Report виден как открытый метод: False
Имя явной реализации: IReporter.Report
```

`SilentReporter` не показывает `Report` среди открытых методов. Интерфейсный вызов находит реализацию через таблицу интерфейса. Имя метода в метаданных содержит `IReporter`.

### Реализация по умолчанию

Интерфейс может дать тело методу. Класс получает реализацию, если не переопределил её.

```csharp
interface IGreeter
{
    string Name { get; }

    string Greet() => $"Привет, {Name}";
}

sealed class User(string name) : IGreeter
{
    public string Name { get; } = name;
}
```

Метод по умолчанию вызывает только через интерфейс. Он не получает доступ к состоянию класса. Реализацию по умолчанию применяют для развития библиотеки без поломки реализаций.

### Стандартные интерфейсы

Три интерфейса встречаются постоянно.

```csharp
sealed class Product(string sku, int price) : IComparable<Product>, IEquatable<Product>
{
    public string Sku { get; } = sku;
    public int Price { get; } = price;

    public int CompareTo(Product? other) => Price.CompareTo(other?.Price ?? -1);
    public bool Equals(Product? other) => other is not null && Sku == other.Sku;
}
```

`IComparable<T>` задаёт порядок для сортировки. `IEquatable<T>` даёт типизированное сравнение без упаковки. `IDisposable` освобождает ресурсы и работает с `using`. Подробно `IDisposable` разбирает глава 9.

### Делегаты

Делегат это типизированная ссылка на метод. Он хранит объект и адрес метода. Стандартные делегаты покрывают частые сигнатуры.

| Делегат | Сигнатура | Типичное применение |
|---|---|---|
| `Action` | Без результата | Действие без значения |
| `Action<T>` | Параметры без результата | Обработчик |
| `Func<T, TResult>` | Параметры и результат | Преобразование |
| `Predicate<T>` | `T` и `bool` | Проверка условия |

Метод подходит по сигнатуре без явного создания делегата. Преобразование метода в делегат называют группой методов.

```csharp
static bool IsPositive(int value) => value > 0;

Func<int, bool> predicate = IsPositive;
Predicate<int> same = IsPositive;
```

Делегаты неизменяемы. Оператор `+=` создаёт новый делегат с добавленным обработчиком. `Delegate.Combine` делает то же явно.

```csharp
Action<string>? pipeline = log;
pipeline = (Action<string>?)Delegate.Combine(pipeline, metric);
```

Многоадресный делегат хранит массив обработчиков. Вызов выполняет их по порядку. Ошибка в одном обработчике прекращает цепочку.

<!-- runnable -->
```csharp
using System;

class Program
{
    static void Main()
    {
        Action<string> log = message => Console.WriteLine($"Журнал: {message}");
        Action<string> metric = message => Console.WriteLine($"Метрика: длина {message.Length}");
        Action<string>? pipeline = log;
        pipeline += metric;

        Console.WriteLine($"Обработчиков: {pipeline!.GetInvocationList().Length}");
        pipeline("заказ-42");
        pipeline -= log;
        Console.WriteLine($"После отписки обработчиков: {pipeline!.GetInvocationList().Length}");
        pipeline("заказ-43");

        pipeline -= metric;
        Console.WriteLine($"Делегат пуст: {pipeline is null}");
    }
}
```

```text
Обработчиков: 2
Журнал: заказ-42
Метрика: длина 8
После отписки обработчиков: 1
Метрика: длина 8
Делегат пуст: True
```

`-=` удаляет обработчик по равенству цели и метода. Удаление отсутствующего обработчика ничего не меняет. После удаления последнего обработчика делегат становится `null`.

### Замыкания

Лямбда может захватить локальную переменную. Компилятор создаёт класс с полем для переменной. Делегат хранит ссылку на экземпляр этого класса.

```csharp
int threshold = 10;
Func<int, bool> predicate = value => value > threshold;
```

Переменная живёт, пока жив делегат. Изменение переменной после создания лямбды видно внутри лямбды. В цикле `for` захватывается одна переменная, поэтому все лямбды видят последнее значение.

`static`-лямбда запрещает захват. Компилятор кэширует её делегат в статическом поле. Повторное создание такой лямбды не выделяет память.

```csharp
Func<int, bool> predicate = static value => value > 10;
```

### События

Событие это делегат с ограниченным доступом. Снаружи типа разрешены только подписка `+=` и отписка `-=`. Вызвать событие может только владелец.

```csharp
sealed class Publisher
{
    public event EventHandler? Tick;

    public void Raise() => Tick?.Invoke(this, EventArgs.Empty);
}
```

Подписка сохраняет делегат в поле события. Делегат хранит ссылку на подписчика. Если подписчик не отписался, сборщик мусора считает его достижимым.

```csharp
var subscriber = new Subscriber();
publisher.Tick += subscriber.OnTick;   // подписка
publisher.Tick -= subscriber.OnTick;   // отписка
```

Собственные аксессоры `add` и `remove` нужны для проверки или хранения в другом месте.

```csharp
private EventHandler? _tick;

public event EventHandler? Tick
{
    add => _tick += value;
    remove => _tick -= value;
}
```

## Под капотом

### Диспетчеризация интерфейса

У каждого типа есть карта интерфейсов. Она связывает метод интерфейса с методом класса. Вызов через интерфейс ищет запись в карте и переходит по адресу.

Поиск кешируется в глобальном кеше диспетчеризации. Кеш использует пару «тип, метод». Повторный вызов того же типа идёт без обхода карты.

```mermaid
flowchart LR
    C["вызов IReporter.Report"] --> Cache["кеш диспетчеризации"]
    Cache -->|промах| Map["карта интерфейсов типа"]
    Map --> Impl["ConsoleReporter.Report"]
    Cache -->|попадание| Impl
```

Явная и неявная реализации отличаются только записью в карте. Для вызывающего кода разницы нет.

### Устройство делегата

Делегат это объект с полями. Он наследует `MulticastDelegate`.

| Поле | Назначение |
|---|---|
| `_target` | Объект, на котором вызывают метод, или `null` |
| `_methodPtr` | Адрес метода |
| `_invocationList` | Массив делегатов для многоадресного вызова |

```mermaid
flowchart LR
    D["объект делегата"] --> T["_target: экземпляр или null"]
    D --> M["_methodPtr: адрес метода"]
    D --> L["_invocationList: массив или null"]
```

Для статического метода `_target` равен `null`. Для экземплярного метода хранится ссылка на объект. Поэтому подписка на метод удерживает объект.

Многоадресный делегат хранит массив в `_invocationList`. Вызов проходит по массиву и вызывает каждый делегат. `GetInvocationList` возвращает копию массива.

### Замыкание как класс

Компилятор превращает захваченные переменные в поля сгенерированного класса. Лямбда становится методом этого класса.

```text
class <>c__DisplayClass0_0
{
    public int threshold;
    public bool <Main>b__0(int value) => value > threshold;
}
```

В горячем цикле такое замыкание выделяет память на каждый вызов фабрики. `static`-лямбда не создаёт класс и кэширует делегат. Измерьте разницу.

<!-- runnable -->
```csharp
using System;
using System.Runtime.CompilerServices;

class Program
{
    // Фабрика без встраивания: каждый вызов создаёт замыкание.
    [MethodImpl(MethodImplOptions.NoInlining)]
    private static Func<int, bool> MakeCapturing(int threshold) => value => value > threshold;

    // static-лямбда не захватывает переменные. Компилятор кэширует её делегат.
    [MethodImpl(MethodImplOptions.NoInlining)]
    private static Func<int, bool> MakeStatic() => static value => value > 10;
    private static long MeasureCapturing(int iterations)
    {
        long before = GC.GetAllocatedBytesForCurrentThread();
        int matches = 0;
        for (int i = 0; i < iterations; i++)
        {
            Func<int, bool> predicate = MakeCapturing(10);
            if (predicate(i))
            {
                matches++;
            }
        }
        return GC.GetAllocatedBytesForCurrentThread() - before;
    }
    private static long MeasureStatic(int iterations)
    {
        _ = MakeStatic(); // прогрев кэша делегата до замера

        long before = GC.GetAllocatedBytesForCurrentThread();
        int matches = 0;
        for (int i = 0; i < iterations; i++)
        {
            Func<int, bool> predicate = MakeStatic();
            if (predicate(i))
            {
                matches++;
            }
        }
        return GC.GetAllocatedBytesForCurrentThread() - before;
    }

    static void Main()
    {
        const int Iterations = 1000;
        long captured = MeasureCapturing(Iterations);
        long withoutCapture = MeasureStatic(Iterations);

        Console.WriteLine($"Захват переменной выделил память: {captured > 0}");
        Console.WriteLine($"static-лямбда выделила память: {withoutCapture > 0}");
        Console.WriteLine($"Разница больше нуля: {captured - withoutCapture > 0}");
    }
}
```

```text
Захват переменной выделил память: True
static-лямбда выделила память: False
Разница больше нуля: True
```

Захват выделил память на каждый вызов. `static`-лямбда не выделила ничего. В горячем коде замените захват параметром или `static`-лямбдой.

### Утечка через событие

Событие хранит делегаты, а делегаты хранят подписчиков. Пока издатель жив, подписчик достижим. Проверьте это через слабую ссылку и сборку мусора.

<!-- runnable -->
```csharp
using System;
using System.Runtime.CompilerServices;

sealed class Publisher
{
    public event EventHandler? Tick;

    public int SubscriberCount => Tick?.GetInvocationList().Length ?? 0;

    public void Raise() => Tick?.Invoke(this, EventArgs.Empty);
}

sealed class Subscriber
{
    public int Count { get; private set; }

    public void OnTick(object? sender, EventArgs e) => Count++;
}

class Program
{
    private static readonly Publisher s_publisher = new();
    // Метод без встраивания: локальная переменная не остаётся на стеке Main.
    [MethodImpl(MethodImplOptions.NoInlining)]
    private static WeakReference SubscribeWithoutUnsubscribe()
    {
        var subscriber = new Subscriber();
        s_publisher.Tick += subscriber.OnTick;
        return new WeakReference(subscriber);
    }

    [MethodImpl(MethodImplOptions.NoInlining)]
    private static WeakReference SubscribeAndUnsubscribe()
    {
        var subscriber = new Subscriber();
        EventHandler handler = subscriber.OnTick;
        s_publisher.Tick += handler;
        s_publisher.Tick -= handler;
        return new WeakReference(subscriber);
    }

    private static void Collect()
    {
        GC.Collect();
        GC.WaitForPendingFinalizers();
        GC.Collect();
    }

    static void Main()
    {
        WeakReference leaked = SubscribeWithoutUnsubscribe();
        WeakReference released = SubscribeAndUnsubscribe();
        Collect();

        Console.WriteLine($"Без отписки объект жив: {leaked.IsAlive}");
        Console.WriteLine($"После отписки объект жив: {released.IsAlive}");
        Console.WriteLine($"Подписчиков у события: {s_publisher.SubscriberCount}");
    }
}
```

```text
Без отписки объект жив: True
После отписки объект жив: False
Подписчиков у события: 1
```

Подписчик без отписки остался жив. Подписчик с отпиской собран. Счётчик подтверждает: в событии остался один обработчик.

`GC.Collect` здесь нужен только для демонстрации. В рабочем коде сборку мусора не вызывают. Обычно её запускает среда выполнения.

## Сравнение с Go и C++

| Свойство | C# | Go | C++ |
|---|---|---|---|
| Реализация контракта | Явное указание интерфейса в объявлении | Неявная, по набору методов | Явное наследование от абстрактного класса |
| Метод по умолчанию | Есть в интерфейсе | Нет | Чисто виртуальный метод без тела |
| Ссылка на функцию | Делегат с целью и методом | Значение функции, замыкание | Указатель на функцию или `std::function` |
| Многоадресный вызов | Делегат с массивом обработчиков | Вручную через срез функций | Вручную через контейнер |
| События | Ключевое слово `event` | Нет, каналы или обратные вызовы | Нет, обратные вызовы |
| Замыкание | Класс с полями и делегат | Структура замыкания в куче | Лямбда с захватом по значению или ссылке |

Go требует только набор методов. C# требует объявить интерфейс в заголовке класса. Явная реализация позволяет одному классу дать разные реализации одного имени для разных интерфейсов.

## Ошибки новичков

1. Подписка на событие без отписки.
   Причина: издатель удерживает подписчика через делегат.
   Исправление: отписывайтесь в `Dispose` или при завершении работы.
2. Сравнение лямбд через `==` не находит обработчик.
   Причина: две одинаковые лямбды создают разные делегаты.
   Исправление: храните делегат в переменной и отписывайтесь той же переменной.
3. Захват переменной цикла `for`.
   Причина: все лямбды видят одно значение переменной.
   Исправление: скопируйте переменную в локальную внутри тела или используйте `foreach`.
4. Вызов явной реализации через класс.
   Причина: явный член не виден в типе класса.
   Исправление: приведите объект к интерфейсу.
5. Пустой `catch` в обработчике события.
   Причина: исключение прекращает цепочку обработчиков.
   Исправление: обрабатывайте ошибку внутри обработчика.

## Практика

### Задание 1. Явная и неявная реализация

**Цель:** закрепить разницу между двумя видами реализации.

**Условие:** объявите интерфейс `IFormatter` с методом `string Format(int value)`. Класс `DecimalFormatter` реализует метод неявно, класс `HexFormatter` явно. Вызовите оба метода через интерфейс и через класс.

**Критерии приёмки:**

- вызов через интерфейс для `HexFormatter` возвращает `FF`;
- обращение `new HexFormatter().Format(255)` не компилируется;
- оба класса реализуют один интерфейс.

**Подсказка:** для явной реализации укажите `string IFormatter.Format(int value)`. Приведите объект к интерфейсу для вызова.

<details>
<summary>Решение</summary>

```csharp
interface IFormatter
{
    string Format(int value);
}

sealed class DecimalFormatter : IFormatter
{
    public string Format(int value) => value.ToString();
}

sealed class HexFormatter : IFormatter
{
    string IFormatter.Format(int value) => value.ToString("X");
}

IFormatter hex = new HexFormatter();
Console.WriteLine(hex.Format(255));
```

Явный метод доступен только через `IFormatter`. Компилятор не видит его в типе `HexFormatter`.

</details>

### Задание 2. Событие с двумя подписчиками

**Цель:** применить подписку и отписку на событии.

**Условие:** объявите событие `Changed`. Подпишите два обработчика. Вызовите событие. Отпишите первый обработчик. Вызовите событие снова. Выведите число вызовов каждого обработчика.

**Критерии приёмки:**

- после первой отправки каждый обработчик вызван один раз;
- после отписки первый обработчик не получает новых вызовов;
- второй обработчик вызван дважды.

**Подсказка:** сохраните делегат первого обработчика в переменной. Отписка требует тот же делегат.

<details>
<summary>Решение</summary>

```csharp
int firstCalls = 0;
int secondCalls = 0;

EventHandler first = (_, _) => firstCalls++;
EventHandler second = (_, _) => secondCalls++;

var publisher = new Publisher();
publisher.Tick += first;
publisher.Tick += second;

publisher.Raise();
publisher.Tick -= first;
publisher.Raise();

Console.WriteLine($"Первый: {firstCalls}, второй: {secondCalls}");
```

Результат: `Первый: 1, второй: 2`. Отписка удаляет только сохранённый делегат.

</details>

### Задание 3. Утечка статического события

**Цель:** найти и исправить утечку через статическое событие.

**Условие:** статический класс `Bus` объявляет событие `Message`. Класс `Listener` подписывается в конструкторе. Добавьте реализацию `IDisposable` с отпиской. Покажите через `WeakReference`, что без отписки объект жив, а с отпиской собран.

**Критерии приёмки:**

- объект без отписки остаётся достижимым после сборки мусора;
- объект с отпиской собран;
- `Dispose` снимает подписку.

**Подсказка:** храните делегат обработчика в поле. В `Dispose` отпишитесь и вызовите `GC.SuppressFinalize` при наличии финализатора.

<details>
<summary>Решение</summary>

```csharp
static class Bus
{
    public static event EventHandler? Message;
    public static void Publish() => Message?.Invoke(null, EventArgs.Empty);
}

sealed class Listener : IDisposable
{
    public Listener()
    {
        Bus.Message += OnMessage;
    }

    private void OnMessage(object? sender, EventArgs e) { }

    public void Dispose()
    {
        Bus.Message -= OnMessage;
    }
}
```

`Dispose` удаляет делегат из статического события. Без вызова `Dispose` статическое поле хранит ссылку на объект до завершения процесса.

</details>

## Вопросы для самопроверки

1. Чем явная реализация интерфейса отличается от неявной?
2. Почему метод интерфейса по умолчанию нельзя вызвать через переменную класса?
3. Что хранит делегат кроме адреса метода?
4. Почему `+=` на делегате создаёт новый объект?
5. Как замыкание удерживает захваченную переменную в памяти?
6. Почему подписка на долгоживущее событие создаёт утечку?

## Что дальше

- [Глава 7. Обобщения и коллекции](../part-3-generics-data/07-generics-collections.md) применяет интерфейсы `IEquatable<T>` и `IComparer<T>` в коллекциях.
- [Глава 8. LINQ, итераторы, отложенное выполнение](../part-3-generics-data/08-linq-iterators.md) строит запросы на делегатах и замыканиях.
- [Глава 9. Исключения и освобождение ресурсов](../part-4-reliability/09-exceptions-dispose.md) разбирает `IDisposable` и отписку в `Dispose`.

## Источники

- [Интерфейсы (руководство по C#)](https://learn.microsoft.com/dotnet/csharp/fundamentals/types/interfaces) — объявление и реализация.
- [Методы интерфейса по умолчанию](https://learn.microsoft.com/dotnet/csharp/advanced-topics/interface-implementation/default-interface-methods-versions) — развитие интерфейсов без поломки реализаций.
- [Делегаты](https://learn.microsoft.com/dotnet/csharp/programming-guide/delegates/) — группы методов и многоадресные делегаты.
- [События](https://learn.microsoft.com/dotnet/csharp/programming-guide/events/) — подписка, отписка, аксессоры `add` и `remove`.
- [Лямбда-выражения и замыкания](https://learn.microsoft.com/dotnet/csharp/language-reference/operators/lambda-expressions) — захват переменных и `static`-лямбды.
- [dotnet/runtime: Delegate.cs](https://github.com/dotnet/runtime/blob/main/src/libraries/System.Private.CoreLib/src/System/Delegate.cs) — поля и устройство делегата.
- [GC.GetAllocatedBytesForCurrentThread](https://learn.microsoft.com/dotnet/api/system.gc.getallocatedbytesforcurrentthread) — измерение аллокаций потока.
