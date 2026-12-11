# Приложение A. Справочник синтаксиса C#

Справочник для быстрой проверки синтаксиса. Главы объясняют причины решений,
здесь собраны формы записи и соответствия. Целевые версии: .NET 10 и C# 14.

## Встроенные типы

| Ключевое слово | Тип .NET | Размер | Диапазон или примечание |
|---|---|---|---|
| `bool` | `System.Boolean` | 1 байт | `true`, `false` |
| `sbyte` | `System.SByte` | 1 байт | −128…127 |
| `byte` | `System.Byte` | 1 байт | 0…255 |
| `short` | `System.Int16` | 2 байта | −32 768…32 767 |
| `ushort` | `System.UInt16` | 2 байта | 0…65 535 |
| `int` | `System.Int32` | 4 байта | −2 147 483 648…2 147 483 647 |
| `uint` | `System.UInt32` | 4 байта | 0…4 294 967 295 |
| `long` | `System.Int64` | 8 байт | −2^63…2^63−1 |
| `ulong` | `System.UInt64` | 8 байт | 0…2^64−1 |
| `nint` | `System.IntPtr` | размер указателя | знаковое целое размера платформы |
| `nuint` | `System.UIntPtr` | размер указателя | беззнаковое целое размера платформы |
| `float` | `System.Single` | 4 байта | IEEE 754, суффикс `f` |
| `double` | `System.Double` | 8 байт | IEEE 754, по умолчанию для дробей |
| `decimal` | `System.Decimal` | 16 байт | 28–29 значащих цифр, суффикс `m` |
| `char` | `System.Char` | 2 байта | единица UTF-16 |
| `string` | `System.String` | ссылка | неизменяемая последовательность UTF-16 |
| `object` | `System.Object` | ссылка | корень иерархии типов |
| `dynamic` | `System.Object` | ссылка | вызовы разрешаются в рантайме |

`int` и `long` неявно расширяются до `decimal`, но не наоборот. `float` и
`double` не годятся для денег: двоичная дробь не представляет `0.1` точно.
Для денег применяйте `decimal`.

## Литералы

| Форма | Пример | Примечание |
|---|---|---|
| десятичный целый | `42` | тип `int` |
| длинный | `42L`, `42UL` | `long`, `ulong` |
| двоичный | `0b1010` | C# 7 |
| шестнадцатеричный | `0xFF` | C# 1 |
| с разделителями | `1_000_000` | C# 7 |
| дробный | `3.14`, `3.14f`, `3.14m` | `double`, `float`, `decimal` |
| экспоненциальный | `1e-3` | `double` |
| символьный | `'A'`, `'\n'`, `'\u0041'` | тип `char` |
| строковый | `"текст"` | экранирование через `\` |
| буквальный строковый | `@"C:\temp"` | без экранирования, `""` для кавычки |
| интерполяция | `$"x = {x}"` | выражения внутри `{}` |
| сырая строка | `"""многострочный "текст" """` | C# 11, кавычки внутри допустимы |
| UTF-8 | `"текст"u8` | C# 11, тип `ReadOnlySpan<byte>` |
| `null` | `null` | ссылка или nullable-значение |

В интерполированной строке формат задают после двоеточия: `$"{value:F2}"`.
Выравнивание задают запятой: `$"{name,10}"`, `$"{name,-10}"`.

## Модификаторы

| Модификатор | Где применяют | Значение |
|---|---|---|
| `public`, `private`, `protected`, `internal` | типы, члены | уровень доступа |
| `protected internal`, `private protected` | члены | комбинация доступа |
| `static` | члены, классы | принадлежит типу, не экземпляру |
| `const` | поля, локальные | значение известно при компиляции |
| `readonly` | поля | присваивание только в конструкторе |
| `sealed` | класс, метод | запрет наследования или переопределения |
| `abstract` | класс, метод | требует реализации в наследнике |
| `virtual` | метод, свойство | разрешает переопределение |
| `override` | метод, свойство | переопределяет базовый член |
| `new` | член | скрывает базовый член с тем же именем |
| `partial` | класс, метод, свойство | часть определения в другом файле |
| `required` | поле, свойство | обязательная инициализация при создании |
| `init` | свойство, индексатор | присваивание только при инициализации |
| `ref`, `out`, `in` | параметры | передача по ссылке или только чтение |
| `params` | параметр | переменное число аргументов |
| `async` | метод, лямбда | метод возвращает `Task` или `ValueTask` |
| `unsafe` | блок, метод, тип | разрешает указатели и `fixed` |
| `volatile` | поле | запрещает часть оптимизаций чтения |
| `extern` | метод | реализация вне C# |

Порядок модификаторов условен, но стиль проекта фиксирует его в `.editorconfig`.
`const` вычисляется при компиляции, `static readonly` при первом обращении
к типу.

## Nullable-аннотации

Контекст `#nullable enable` включает проверку ссылок на `null`. Аннотации
не меняют поведение в рантайме, они дают предупреждения компилятора.

```csharp
#nullable enable
string? maybe = null;          // ссылка может быть null
string always = "текст";       // ссылка не должна быть null
int? count = null;             // Nullable<int>, значимый тип

string first = maybe ?? "нет";       // подстановка при null
maybe ??= "значение";                // присваивание, если null
int length = maybe?.Length ?? 0;     // условный доступ
string sure = maybe!;                // подавление предупреждения
```

Оператор `!` не проверяет значение. Он сообщает компилятору, что `null`
невозможен. Ошибка здесь приводит к `NullReferenceException` в рантайме.

## Проверка переполнения

`checked` и `unchecked` управляют проверкой арифметики целых чисел:

```csharp
int max = int.MaxValue;
int wrapped = unchecked(max + 1);   // переполнение без исключения
int failed = checked(max + 1);      // OverflowException
```

Проверка по умолчанию выключена для обычных операций. Включают её свойством
`<CheckForOverflowUnderflow>true</CheckForOverflowUnderflow>` или блоком
`checked`.

## Сопоставление с образцом

| Образец | Пример |
|---|---|
| константа | `x is 0` |
| тип | `obj is string s` |
| объявление с типом | `obj is List<int> list` |
| сравнение | `x is > 0` |
| логический | `x is >= 0 and <= 100`, `not null`, `a or b` |
| свойство | `p is { Name: "a", Age: > 18 }` |
| позиционный | `point is (0, 0)` |
| список | `list is [first, .., last]` |
| `var` | `x is var copy` |
| `when` | `obj is int n when n > 0` |
| `not` | `value is not null` |

`is` с образцом объявляет переменную в области видимости условия. Список
`[first, .., last]` требует C# 11.

## switch-выражения

```csharp
static string Describe(object value) => value switch
{
    int n when n < 0 => "отрицательное",
    0 => "ноль",
    int => "положительное",
    string { Length: 0 } => "пустая строка",
    string => "строка",
    null => "нет значения",
    _ => "другое",
};
```

`switch`-выражение возвращает значение. Ветки обязаны покрывать все случаи,
иначе компилятор предупреждает. `_` это образец-отбрасывание. Оператор `switch`
с `case` по-прежнему нужен для побочных действий.

## Коллекции и выражения коллекций

Выражение коллекции создаёт массив или коллекцию в зависимости от целевого типа
(C# 12):

```csharp
int[] numbers = [1, 2, 3];
List<string> names = ["a", "b"];
Span<int> span = [10, 20, 30];

int[] combined = [0, ..numbers, 4];        // оператор расширения
ReadOnlySpan<byte> bytes = [1, 2, 3];
```

Индексы и диапазоны: `array[^1]` — последний элемент, `array[1..3]` — срез.
`..` в выражении коллекции раскрывает другую коллекцию. Целевой тип определяет
результат, поэтому `var x = [1, 2]` не компилируется.

Инициализаторы словаря и объекта:

```csharp
var map = new Dictionary<string, int> { ["a"] = 1, ["b"] = 2 };
var order = new Order { Id = 1, Total = 100m };
var point = new Point(1, 2);              // целевой `new`
```

## Span и стек

`Span<T>` и `ReadOnlySpan<T>` — ссылки на непрерывную область памяти без
выделения в куче. Это `ref struct`: их нельзя хранить в поле класса, упаковывать
в `object` или передавать в `async`-метод.

```csharp
Span<int> buffer = stackalloc int[16];
buffer[0] = 1;

ReadOnlySpan<char> text = "abc".AsSpan();
ReadOnlySpan<byte> bytes = "abc"u8;
```

`stackalloc` выделяет память в стеке текущего метода. Размер ограничен стеком
потока. Для больших объёмов используйте `ArrayPool<T>.Shared`.

## unsafe и указатели

```csharp
unsafe
{
    int value = 42;
    int* pointer = &value;
    *pointer = 43;
}
```

Код с указателями требует `<AllowUnsafeBlocks>true</AllowUnsafeBlocks>`.
`fixed` закрепляет управляемый объект на время работы блока:

```csharp
unsafe
{
    fixed (char* p = "abc")
    {
        Console.WriteLine(*p);
    }
}
```

Сборщик мусора перемещает объекты в куче. `fixed` запрещает перемещение
на время блока.

## using и освобождение ресурсов

```csharp
using FileStream stream = File.OpenRead("data.bin");   // объявление using
using (var reader = new StreamReader(stream))           // оператор using
{
    Console.WriteLine(reader.ReadLine());
}
```

Объявление `using` освобождает объект в конце области видимости. Тип реализует
`IDisposable` или `IAsyncDisposable`. Для асинхронного освобождения применяют
`await using`.

## Пространства имён и верхнеуровневые операторы

```csharp
global using System.Text;          // C# 10, действует во всём проекте
using System.Collections.Generic;

namespace Shop.Orders;             // файловая форма, C# 10

public sealed class Order { }
```

Верхнеуровневые операторы заменяют `Main`:

```csharp
Console.WriteLine("Старт");

static int Add(int a, int b) => a + b;
```

Компилятор создаёт класс `Program` с методом `Main`. Типы объявляют после
операторов. В проекте допустим только один файл с верхнеуровневыми операторами.

## Записи

```csharp
public record Person(string Name, int Age);

public readonly record struct Point(double X, double Y);

var a = new Person("Анна", 30);
var b = a with { Age = 31 };        // копия с изменением
```

`record` даёт равенство по значениям, `ToString`, деконструкцию и `with`.
`record struct` — значимый тип с теми же возможностями. Наследование записей
разрешено только от записей.

## Классы, структуры, интерфейсы

```csharp
public interface IRepository<T>
{
    T? Find(int id);
    void Save(T item);
}

public abstract class Entity
{
    public required int Id { get; init; }
    public abstract string Describe();
}

public sealed class Order : Entity
{
    public override string Describe() => $"Заказ {Id}";
}

public readonly struct Money(decimal amount)
{
    public decimal Amount { get; } = amount;
}
```

`required` требует инициализации при создании объекта. `init` разрешает
присваивание только в инициализаторе. Основной конструктор класса (`class C(...)`)
появился в C# 12. Параметры основного конструктора доступны во всём теле класса.

## Делегаты, события, лямбды

```csharp
public delegate int Operation(int left, int right);
public event EventHandler? Changed;

Func<int, int, int> add = (a, b) => a + b;
Action<string> print = Console.WriteLine;
Predicate<int> isPositive = value => value > 0;

Changed?.Invoke(this, EventArgs.Empty);
```

`Func<...>` возвращает значение, `Action<...>` не возвращает. Замыкание
захватывает переменные из окружающего метода и размещает их в объекте-замыкании.

## async и await

```csharp
public async Task<int> LoadAsync(CancellationToken token)
{
    await Task.Delay(100, token);
    return 42;
}

public async ValueTask<int> ReadAsync()
{
    await Task.Yield();
    return 1;
}
```

`async Task` для асинхронных методов без результата, `async Task<T>` с
результатом. `async void` допустим только для обработчиков событий. Отмену
передают через `CancellationToken`.

## Команды dotnet

| Команда | Назначение |
|---|---|
| `dotnet new console -n App` | создать консольный проект |
| `dotnet new classlib -n Lib` | создать библиотеку |
| `dotnet new xunit -n Tests` | создать тестовый проект |
| `dotnet new sln -n Shop` | создать решение |
| `dotnet sln add Lib/Lib.csproj` | добавить проект в решение |
| `dotnet build -c Release` | собрать |
| `dotnet run --project App` | запустить проект |
| `dotnet run --file Program.cs` | запустить один файл |
| `dotnet test` | запустить тесты |
| `dotnet test --filter "FullyQualifiedName~Ports"` | фильтр тестов |
| `dotnet test --collect:"XPlat Code Coverage"` | собрать покрытие |
| `dotnet pack -c Release -o ./packages` | собрать пакет |
| `dotnet publish -c Release -r linux-x64` | опубликовать |
| `dotnet publish -p:PublishAot=true` | публикация с AOT |
| `dotnet format` | форматирование и стиль |
| `dotnet format --verify-no-changes` | проверка без правки |
| `dotnet list package` | список пакетов проекта |
| `dotnet list package --vulnerable` | поиск уязвимостей |
| `dotnet nuget why <проект> <пакет>` | граф зависимости |
| `dotnet nuget locals all --clear` | очистка кэша NuGet |
| `dotnet --info` | сведения о SDK и среде выполнения |

## Команды NuGet

| Команда | Назначение |
|---|---|
| `dotnet add package X --version 1.2.0` | добавить пакет |
| `dotnet remove package X` | удалить пакет |
| `dotnet restore` | восстановить зависимости |
| `dotnet restore --locked-mode` | restore по lock-файлу |
| `dotnet nuget add source <url> -n name` | добавить источник |
| `dotnet nuget list source` | список источников |
| `dotnet nuget remove source name` | удалить источник |
| `dotnet nuget push X.nupkg --source <url>` | опубликовать пакет |

Источники и карта источников хранятся в `nuget.config`. Версию пакета задают
в `csproj` или в `Directory.Packages.props` при централизованном управлении.

## Изменения C# 10–14

| Версия | Основное |
|---|---|
| C# 10 | файловые пространства имён, `global using`, `record struct`, `with` для структур, интерполяция в `const` |
| C# 11 | сырые строки, список-образцы, `required`, UTF-8 литералы, статические абстрактные члены, `file`-типы |
| C# 12 | основные конструкторы классов, выражения коллекций, псевдонимы любых типов, `ref readonly` параметры |
| C# 13 | `params` для коллекций, `lock` на `System.Threading.Lock`, escape-последовательность `\e`, частичные свойства |
| C# 14 | свойства с полем `field`, блоки расширений `extension`, условное присваивание `?.=`, частичные конструкторы и события |

Синтаксис новее C# 14 в курсе не применяют. Версию языка фиксируют свойством
`<LangVersion>14</LangVersion>`, если SDK по умолчанию выбирает другую.

## Пример

Пример проверяет выражения коллекций, образцы и `switch`-выражение.

<!-- runnable -->
```csharp
int[] values = [0, 5, 10];
int[] extended = [-1, ..values, 15];

foreach (int value in extended)
{
    string kind = value switch
    {
        < 0 => "отрицательное",
        0 => "ноль",
        > 0 and < 10 => "малое",
        _ => "большое",
    };
    Console.WriteLine($"{value}: {kind}");
}

string first = extended is [var head, ..] ? head.ToString() : "пусто";
Console.WriteLine($"Первый элемент: {first}");
```

```text
-1: отрицательное
0: ноль
5: малое
10: большое
15: большое
Первый элемент: -1
```

## Источники

- [C# language reference](https://learn.microsoft.com/dotnet/csharp/language-reference/):
  синтаксис по разделам.
- [What is new in C#](https://learn.microsoft.com/dotnet/csharp/whats-new/):
  изменения по версиям.
- [C# specification](https://learn.microsoft.com/dotnet/csharp/language-reference/language-specification/):
  формальное описание языка.
- [Pattern matching](https://learn.microsoft.com/dotnet/csharp/fundamentals/functional/pattern-matching):
  образцы и `switch`-выражения.
- [Collection expressions](https://learn.microsoft.com/dotnet/csharp/language-reference/operators/collection-expressions):
  синтаксис `[...]` и оператор расширения.
- [Span and memory](https://learn.microsoft.com/dotnet/standard/memory-and-spans/):
  `Span<T>`, `stackalloc`, ограничения `ref struct`.
