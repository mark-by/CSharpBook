# Глава 2. Типы, память, упаковка

> **Что вы изучите:** чем значимый тип отличается от ссылочного. Как объект
> устроен в памяти. Сколько байт занимает структура. Как измерить упаковку и
> убрать её обобщениями. Когда применять `decimal` вместо `double`.
>
> **Уровень:** 🔵 средний
>
> **Время:** примерно 80 минут

## Зачем это нужно

В Go вы привыкли: структура копируется, указатель ссылается. В C# то же правило выражено
типом: `struct` копируется, `class` нет. Если не знать этого различия, исправление поля в
одном месте программы молча меняет данные в другом месте.

Вторая причина: аллокации. Передача `int` через `object` создаёт объект в куче. В горячем
цикле это даёт мегабайты мусора и лишнюю работу сборщика мусора. Глава учит измерять такие
аллокации, а не угадывать их.

## Теория

### Значимые и ссылочные типы

Система типов делится на две группы. Значимый тип хранит само значение. Ссылочный тип хранит
ссылку на объект в куче.

| Группа | Примеры | Присваивание |
|---|---|---|
| Значимые | `int`, `double`, `bool`, `decimal`, `DateTime`, `struct`, `record struct` | копирует значение |
| Ссылочные | `string`, `object`, массивы, `class`, `record`, делегаты | копирует ссылку |

Проверьте копирование на практике:

<!-- runnable -->
```csharp
var structFirst = new PointStruct { X = 1, Y = 2 };
var structSecond = structFirst;
structSecond.X = 100;
Console.WriteLine($"structFirst.X: {structFirst.X}");
Console.WriteLine($"structSecond.X: {structSecond.X}");

var classFirst = new PointClass { X = 1, Y = 2 };
var classSecond = classFirst;
classSecond.X = 100;
Console.WriteLine($"classFirst.X: {classFirst.X}");
Console.WriteLine($"classSecond.X: {classSecond.X}");

var record = new PointRecord(1, 2);
var changed = record with { X = 100 };
Console.WriteLine($"record: {record}");
Console.WriteLine($"changed: {changed}");
Console.WriteLine($"Равенство по значению: {new PointRecord(1, 2) == record}");

struct PointStruct { public int X; public int Y; }

sealed class PointClass { public int X; public int Y; }

readonly record struct PointRecord(int X, int Y);
```

Вывод:

```text
structFirst.X: 1
structSecond.X: 100
classFirst.X: 100
classSecond.X: 100
record: PointRecord { X = 1, Y = 2 }
changed: PointRecord { X = 100, Y = 2 }
Равенство по значению: True
```

Изменение копии структуры не трогает оригинал. Изменение объекта через вторую ссылку видно
через первую. `record struct` добавляет равенство по значению, печать полей и оператор
`with`, но остаётся значимым типом.

### Стек и куча

Среда выполнения выбирает место хранения по типу и по роли переменной. Анализа утечки, как в
Go, здесь нет: компилятор не переносит объект в кучу из-за возвращения ссылки.

| Данные | Где лежат |
|---|---|
| Локальная переменная значимого типа | стек потока |
| Локальная переменная ссылочного типа | ссылка на стеке, объект в куче |
| Поле значимого типа внутри класса | внутри объекта в куче |
| Поле ссылочного типа внутри структуры | ссылка внутри структуры, объект в куче |
| Массив | объект в куче, элементы значимых типов внутри него |
| Захваченная лямбдой переменная | поле сгенерированного класса в куче |

Структура, объявленная полем класса, живёт в куче вместе с объектом. Поэтому фраза
«структуры всегда на стеке» неверна.

### Размер и выравнивание

Размер значимого типа измеряется через `Unsafe.SizeOf<T>()`. Метод требует `using
System.Runtime.CompilerServices;`, но не требует `unsafe`-блока.

<!-- runnable -->
```csharp
using System.Runtime.CompilerServices;
using System.Runtime.InteropServices;

GC.KeepAlive(new LongIntBool { Value = 1, Count = 2, Flag = true });
GC.KeepAlive(new BoolLongInt { Flag = true, Value = 1, Count = 2 });
GC.KeepAlive(new LongBoolInt { Value = 1, Flag = true, Count = 2 });
GC.KeepAlive(new PackedBoolLongInt { Flag = true, Value = 1, Count = 2 });
GC.KeepAlive(new Marker { Value = 1 });

Console.WriteLine($"LongIntBool: {Unsafe.SizeOf<LongIntBool>()}");
Console.WriteLine($"BoolLongInt: {Unsafe.SizeOf<BoolLongInt>()}");
Console.WriteLine($"LongBoolInt: {Unsafe.SizeOf<LongBoolInt>()}");
Console.WriteLine($"PackedBoolLongInt: {Unsafe.SizeOf<PackedBoolLongInt>()}");
Console.WriteLine($"PackedBoolLongInt через Marshal: {Marshal.SizeOf<PackedBoolLongInt>()}");
Console.WriteLine($"Размер ссылки на Marker: {Unsafe.SizeOf<Marker>()}");

struct LongIntBool { public long Value; public int Count; public bool Flag; }
struct BoolLongInt { public bool Flag; public long Value; public int Count; }
struct LongBoolInt { public long Value; public bool Flag; public int Count; }

[StructLayout(LayoutKind.Sequential, Pack = 1)]
struct PackedBoolLongInt { public bool Flag; public long Value; public int Count; }

sealed class Marker { public long Value; }
```

Вывод на 64-разрядном процессе:

```text
LongIntBool: 16
BoolLongInt: 24
LongBoolInt: 16
PackedBoolLongInt: 13
PackedBoolLongInt через Marshal: 16
Размер ссылки на Marker: 8
```

Поля `long` требуют выравнивания по 8 байтам. Порядок `bool, long, int` вставляет семь байт
заполнения после `bool`. Порядок `long, int, bool` обходится без внутреннего заполнения: 16
байт вместо 24.

Атрибут `StructLayout` управляет раскладкой. `Pack = 1` убирает выравнивание, поэтому размер
стал 13 байт. Цена: невыравненный доступ к `long`.

`Marshal.SizeOf` отвечает на другой вопрос: сколько байт займёт структура при передаче в
неуправляемый код. По умолчанию `bool` маршалируется как четырёхбайтный `BOOL`, поэтому
`Marshal.SizeOf` дал 16 вместо 13. Для управляемой памяти используйте `Unsafe.SizeOf`. Для
границы с нативным кодом используйте `Marshal.SizeOf`.

### Упаковка и распаковка

Упаковка создаёт объект в куче и копирует туда значение. Распаковка достаёт значение
обратно. Упаковка возникает при приведении значимого типа к `object`, к `System.ValueType`
или к интерфейсу, который не вызывается через обобщённое ограничение.

Аллокации измеряются через `GC.GetAllocatedBytesForCurrentThread`. Метод возвращает число
байт, выделенных текущим потоком.

<!-- runnable -->
```csharp
const int iterations = 10_000;

long before = GC.GetAllocatedBytesForCurrentThread();
for (int i = 0; i < iterations; i++)
{
    object boxed = i;
    GC.KeepAlive(boxed);
}

long boxedBytes = GC.GetAllocatedBytesForCurrentThread() - before;
Console.WriteLine($"Упаковка: {boxedBytes} байт, на итерацию {boxedBytes / iterations}");

int sum = CompareGeneric(0, 0); // Разогрев обобщённого компаратора.
before = GC.GetAllocatedBytesForCurrentThread();
for (int i = 0; i < iterations; i++)
{
    sum += CompareThroughObject(i, i);
}

long objectBytes = GC.GetAllocatedBytesForCurrentThread() - before;
Console.WriteLine($"Сравнение через object: {objectBytes} байт");

before = GC.GetAllocatedBytesForCurrentThread();
for (int i = 0; i < iterations; i++)
{
    sum += CompareGeneric(i, i);
}

long genericBytes = GC.GetAllocatedBytesForCurrentThread() - before;
Console.WriteLine($"Обобщённое сравнение: {genericBytes} байт");
Console.WriteLine($"Контрольная сумма: {sum}");

static int CompareThroughObject(object left, object right) => left.Equals(right) ? 1 : 0;

static int CompareGeneric<T>(T left, T right) => EqualityComparer<T>.Default.Equals(left, right) ? 1 : 0;
```

Вывод:

```text
Упаковка: 240000 байт, на итерацию 24
Сравнение через object: 480000 байт
Обобщённое сравнение: 0 байт
Контрольная сумма: 20001
```

Один упакованный `int` занимает 24 байта. Указатель на таблицу методов — 8 байт. Заголовок
объекта — 8 байт. Значение — 4 байта и заполнение. Два параметра `object` дают 48 байт на
итерацию. Обобщённый метод не упаковывает: для `int` JIT генерирует специализированный код.

Разогрев важен. Первый вызов `EqualityComparer<int>.Default` создаёт компаратор, и его
аллокация попадёт в замер без подготовительного вызова.

### Nullable, default и required

`Nullable<T>` оборачивает значимый тип. Запись `int?` это сокращение для `Nullable<int>`.
Структура хранит флаг `hasValue` и само значение, поэтому `int?` занимает 8 байт, а не 4.

`default` даёт значение по умолчанию: ноль для чисел, `null` для ссылок, `HasValue == false`
для `Nullable<T>`.

Проверка ссылок, допускающих `null`, включается свойством `Nullable`. Она работает на этапе
компиляции: аннотация `string?` не меняет представление ссылки. Оператор `!` подавляет
предупреждение, но не добавляет проверку в машинный код.

Модификатор `required` требует задать свойство при создании объекта. Он проверяется
компилятором и атрибутами, а не отдельной инструкцией IL.

<!-- runnable -->
```csharp
int? missing = null;
int? present = 5;
Console.WriteLine($"missing.HasValue: {missing.HasValue}");
Console.WriteLine($"missing.GetValueOrDefault(): {missing.GetValueOrDefault()}");
Console.WriteLine($"present.Value: {present.Value}");
Console.WriteLine($"default(int): {default(int)}");
Console.WriteLine($"default(string) is null: {default(string) is null}");

string? text = null;
try { Console.WriteLine(text!.Length); }
catch (NullReferenceException exception) { Console.WriteLine($"Поймано: {exception.GetType().Name}"); }

var user = new User { Name = "Ада" };
Console.WriteLine($"Пользователь: {user.Name}");

sealed class User
{
    public required string Name { get; init; }
}
```

Вывод:

```text
missing.HasValue: False
missing.GetValueOrDefault(): 0
present.Value: 5
default(int): 0
default(string) is null: True
Поймано: NullReferenceException
Пользователь: Ада
```

Предупреждение компилятора не заменяет проверку. Здесь `text!` привело к
`NullReferenceException` во время выполнения.

### decimal и double

`double` это двоичное число с плавающей точкой по IEEE 754. Десятичные дроби
0,1 и 0,2 не представляются в нём точно. `decimal` хранит десятичную мантиссу
и десятичный масштаб, поэтому подходит для денег.

<!-- runnable -->
```csharp
using System.Globalization;
using System.Runtime.CompilerServices;

double third = 0.1 + 0.2;
Console.WriteLine($"double 0.1 + 0.2 == 0.3: {third == 0.3}");
Console.WriteLine($"Точное значение: {third.ToString("R", CultureInfo.InvariantCulture)}");

decimal exact = 0.1m + 0.2m;
Console.WriteLine($"decimal 0.1 + 0.2 == 0.3: {exact == 0.3m}");
Console.WriteLine($"Размер decimal: {Unsafe.SizeOf<decimal>()} байт");
Console.WriteLine($"Размер double: {Unsafe.SizeOf<double>()} байт");
```

Вывод:

```text
double 0.1 + 0.2 == 0.3: False
Точное значение: 0.30000000000000004
decimal 0.1 + 0.2 == 0.3: True
Размер decimal: 16 байт
Размер double: 8 байт
```

| Свойство | double | decimal |
|---|---|---|
| Размер | 8 байт | 16 байт |
| Основание | двоичное | десятичное |
| Точность | 15–17 значащих цифр | 28–29 значащих цифр |
| Аппаратная поддержка | инструкции процессора | программная реализация |
| Типичное применение | научные расчёты, метрики | деньги, тарифы |

`decimal` медленнее и занимает больше памяти. Выбирайте его там, где важна десятичная
точность, а не скорость.

## Под капотом

### Заголовок объекта

Каждый объект в куче начинается со служебных данных. На 64-разрядном процессе раскладка
такая:

| Смещение | Содержимое |
|---|---|
| −8 | указатель на таблицу методов, MethodTable |
| 0 | заголовок объекта: индекс блока синхронизации, биты сборки мусора |
| +8 | первое поле объекта |

Ссылка указывает на заголовок объекта, а указатель на таблицу методов лежит перед ним.
Таблица методов описывает тип: размер, базовый тип, список методов, виртуальные слоты. Вызов
`GetType()` читает именно её.

Строка и массив добавляют поле длины после заголовка. Раскладка строки разобрана в главе 3.

### Раскладка структур

Для структуры `BoolLongInt` раскладка на 64-разрядном процессе:

| Смещение | Поле | Байты |
|---|---|---|
| 0 | `Flag` | 1 |
| 1–7 | заполнение | 7 |
| 8 | `Value` | 8 |
| 16 | `Count` | 4 |
| 20–23 | заполнение до кратности 8 | 4 |

Для `LongIntBool` внутреннего заполнения нет. `long` лежит на смещении 0. `int` на смещении
8, `bool` на смещении 12. В конце три байта заполнения.

Режим `LayoutKind.Auto` разрешает среде выполнения менять порядок полей.
`LayoutKind.Sequential` сохраняет порядок объявления. Для границы с нативным кодом выбирайте
`Sequential` или `Explicit`.

```mermaid
flowchart LR
    subgraph Stack[Стек потока]
        A[structSecond: копия X и Y]
        B[classSecond: ссылка]
        C[classFirst: ссылка]
    end
    subgraph Heap[Управляемая куча]
        D[PointClass: MethodTable, заголовок, X = 100, Y = 2]
        E[boxed int: MethodTable, заголовок, значение]
    end
    B --> D
    C --> D
```

### Как убрать упаковку

Три приёма покрывают большинство случаев:

- обобщённый метод с ограничением `where T : struct` вместо параметра `object`;
- обобщённый интерфейс `IEquatable<T>` вместо `object.Equals`;
- `Span<T>` вместо создания подстрок и подмассивов, см. главу 3.

Обобщения в .NET реифицированы: информация о типе сохраняется в среде выполнения. Для
значимых типов JIT генерирует отдельный код, поэтому упаковка не нужна. Для ссылочных типов
код общий, потому что ссылка всегда одного размера.

## Сравнение с Go и C++

| Вопрос | Go | C++ | C# |
|---|---|---|---|
| Копирование | по умолчанию для структур | по умолчанию для значений | для `struct`, ссылка для `class` |
| Указатели | явные `*T` | явные `T*` и ссылки | скрытые ссылки на объекты |
| Анализ утечки | есть, значение уходит в кучу | нет, программист управляет временем жизни | нет, место определяется типом |
| Передача любого значения | `interface{}` с двумя словами | `std::any` или шаблоны | `object` с упаковкой значимых типов |
| Освобождение памяти | сборка мусора | деструктор и `unique_ptr` | сборка мусора |
| Обобщения | мономорфизация и словари типов | мономорфизация шаблонов | реификация, специализация для значимых типов |

Отличие от Go заслуживает внимания. `interface{}` в Go хранит указатель на тип и указатель
на данные, маленькое значение может остаться внутри второго слова. `object` в C# всегда
ссылка, поэтому значимый тип требует отдельного объекта.

## Ошибки новичков

1. Изменение поля структуры в списке не сохраняется.
   Причина: индексатор возвращает копию.
   Исправление: присвойте изменённую копию обратно или используйте класс.
2. Цикл выделяет мегабайты при работе с `int`.
   Причина: параметр `object` или необобщённая коллекция вызывает упаковку.
   Исправление: примените обобщённый метод. Измерьте аллокации повторно.
3. `Unsafe.SizeOf` и `Marshal.SizeOf` дают разные числа.
   Причина: правила маршалинга отличаются от управляемой раскладки.
   Исправление: выбирайте измерение по задаче. Не смешивайте их.
4. Сумма денег расходится на копейки.
   Причина: расчёт в `double`.
   Исправление: примените `decimal` для денежных величин.
5. `text!.Length` падает с `NullReferenceException`.
   Причина: оператор `!` только подавляет предупреждение.
   Исправление: проверьте значение на `null` перед обращением.
6. `int?` занимает больше памяти, чем ожидалось.
   Причина: `Nullable<T>` хранит флаг и значение с выравниванием.
   Исправление: учитывайте 8 байт для `int?` при расчёте объёма данных.

## Практика

### Задание 1. Порядок полей

**Цель:** научиться измерять влияние порядка полей на размер структуры.

**Условие:** объявите две структуры с полями `byte`, `long`, `int`. В первой порядок `byte,
long, int`, во второй `long, int, byte`. Выведите размеры через `Unsafe.SizeOf`.

**Критерии приёмки:**

- программа печатает два размера;
- на 64-разрядном процессе первая структура занимает 24 байта, вторая 16 байт;
- программа завершается с кодом 0.

**Подсказка:** достаточно вызвать `Unsafe.SizeOf<T>()` для каждого типа.

<details>
<summary>Решение</summary>

```csharp
using System.Runtime.CompilerServices;

Console.WriteLine(Unsafe.SizeOf<First>());
Console.WriteLine(Unsafe.SizeOf<Second>());

struct First { public byte Tag; public long Value; public int Count; }
struct Second { public long Value; public int Count; public byte Tag; }
```

Вывод на 64-разрядном процессе:

```text
24
16
```

После `byte` вставляется семь байт заполнения. Перенос `long` в начало убирает внутреннее
заполнение, остаётся только хвостовое.

</details>

### Задание 2. Замер упаковки

**Цель:** закрепить измерение аллокаций.

**Условие:** измерьте, сколько байт выделяет цикл из 1000 итераций, где каждый `int`
присваивается переменной типа `object`. Выведите общий объём и объём на итерацию.

**Критерии приёмки:**

- общий объём равен 24000 байт на 64-разрядном процессе;
- объём на итерацию равен 24;
- вывод содержит оба числа.

**Подсказка:** замерьте разность `GC.GetAllocatedBytesForCurrentThread` до и после цикла.

<details>
<summary>Решение</summary>

```csharp
const int iterations = 1000;
long before = GC.GetAllocatedBytesForCurrentThread();
for (int i = 0; i < iterations; i++)
{
    object boxed = i;
    GC.KeepAlive(boxed);
}

long allocated = GC.GetAllocatedBytesForCurrentThread() - before;
Console.WriteLine($"Всего: {allocated}");
Console.WriteLine($"На итерацию: {allocated / iterations}");
```

`GC.KeepAlive` запрещает оптимизации выбросить объект до конца цикла. Число 24 получается из
служебных данных объекта и выравнивания.

</details>

### Задание 3. Убрать упаковку обобщением

**Цель:** научиться заменять `object` обобщённым параметром.

**Условие:** перепишите метод `static bool Same(object left, object right)` на обобщённый
метод с `EqualityComparer<T>.Default`. Докажите замером, что цикл из
10 000 сравнений `int` не выделяет память.

**Критерии приёмки:**

- сигнатура метода содержит параметр типа `T`;
- после разогрева замер показывает 0 байт;
- результат сравнения равных значений равен `True`.

**Подсказка:** сделайте один вызов метода до начала замера.

<details>
<summary>Решение</summary>

```csharp
Same(0, 0); // Разогрев компаратора.
long before = GC.GetAllocatedBytesForCurrentThread();
bool result = true;
for (int i = 0; i < 10_000; i++)
{
    result &= Same(i, i);
}

Console.WriteLine($"Байт: {GC.GetAllocatedBytesForCurrentThread() - before}");
Console.WriteLine($"Результат: {result}");

static bool Same<T>(T left, T right) => EqualityComparer<T>.Default.Equals(left, right);
```

Обобщённый вызов специализируется для `int`. Компаратор создаётся один раз при разогреве,
поэтому в замер попадает ноль байт.

</details>

### Задание 4. Деньги и точность

**Цель:** научиться выбирать числовой тип по требованию точности.

**Условие:** посчитайте стоимость трёх товаров по 0,10. Сравните с 0,30. Сделайте расчёт на
`double` и на `decimal`. Выведите оба сравнения.

**Критерии приёмки:**

- сравнение на `double` печатает `False`;
- сравнение на `decimal` печатает `True`;
- сумма на `decimal` печатается как `0.30`.

**Подсказка:** литералы `decimal` пишутся с суффиксом `m`.

<details>
<summary>Решение</summary>

```csharp
double rough = 0.1 + 0.1 + 0.1;
decimal exact = 0.1m + 0.1m + 0.1m;
Console.WriteLine($"double: {rough == 0.3}");
Console.WriteLine($"decimal: {exact == 0.3m}");
Console.WriteLine($"Сумма: {exact}");
```

Двоичное представление накапливает ошибку округления. Десятичный тип хранит точные цифры,
поэтому сравнение проходит без эпсилона.

</details>

### Задание 5. Размер собственной структуры

**Цель:** самостоятельно применить измерения к новому типу.

**Условие:** объявите структуру `Measurement` с полями `bool IsValid`, `decimal Amount`,
`int Channel`. Определите размер. Затем измените порядок полей так, чтобы уменьшить его,
если это возможно. Выведите оба размера.

**Критерии приёмки:**

- программа печатает исходный и новый размер;
- новый размер не превышает исходный;
- в решении объяснено, какое заполнение удалось убрать или почему его нет.

**Подсказка:** учитывайте выравнивание `decimal` по 8 байтам на 64-разрядном процессе.

<details>
<summary>Решение</summary>

```csharp
using System.Runtime.CompilerServices;

Console.WriteLine($"Исходный порядок: {Unsafe.SizeOf<Measurement>()}");
Console.WriteLine($"Новый порядок: {Unsafe.SizeOf<MeasurementOrdered>()}");

struct Measurement
{
    public bool IsValid;
    public decimal Amount;
    public int Channel;
}

struct MeasurementOrdered
{
    public decimal Amount;
    public int Channel;
    public bool IsValid;
}
```

Вывод на 64-разрядном процессе:

```text
Исходный порядок: 32
Новый порядок: 24
```

Исходный порядок вставляет семь байт заполнения после `bool`. Новый порядок кладёт `decimal`
на смещение 0, `int` на смещение 16 и `bool` на смещение 20.

</details>

## Вопросы для самопроверки

1. Почему поле структуры внутри класса не лежит на стеке?
2. Чем указатель на таблицу методов отличается от заголовка объекта?
3. Почему `Unsafe.SizeOf<SomeClass>()` не показывает размер объекта в куче?
4. В каких трёх случаях значимый тип упаковывается?
5. Почему обобщённый метод убирает упаковку для `int`, а не создаёт её скрыто?
6. Почему `Marshal.SizeOf` для структуры с `bool` может быть больше
`Unsafe.SizeOf`?
7. Что проверяет `required`, и остаётся ли эта проверка во время выполнения?
8. Когда `double` предпочтительнее `decimal`, несмотря на ошибку округления?

## Что дальше

- [Глава 3. Строки, `Span<T>`, кодировки](03-strings-spans.md) продолжает тему
аллокаций: срезы строк без копирования.
- [Глава 4. Классы, структуры, записи](../part-2-object-model/04-classes-structs-records.md)
разбирает конструкторы и равенство по значению.
- [Глава 10. Сборка мусора](../part-5-concurrency/10-gc.md) объясняет, что
происходит с выделенными объектами дальше.

## Источники

- <https://learn.microsoft.com/dotnet/csharp/language-reference/builtin-types/value-types>
: значимые типы и `Nullable<T>`.
- <https://learn.microsoft.com/dotnet/csharp/language-reference/builtin-types/reference-types>
: ссылочные типы.
- <https://learn.microsoft.com/dotnet/csharp/language-reference/builtin-types/floating-point-numeric-types>
: представление `double` и `decimal`.
- <https://learn.microsoft.com/dotnet/csharp/language-reference/proposals/csharp-9.0/records>
: семантика записей и равенства по значению.
- <https://learn.microsoft.com/dotnet/api/system.runtime.interopservices.structlayoutattribute>
: режимы раскладки и упаковка полей.
- <https://learn.microsoft.com/dotnet/api/system.gc.getallocatedbytesforcurrentthread>
: измерение аллокаций текущего потока.
- <https://learn.microsoft.com/dotnet/csharp/nullable-references> : проверка
ссылок, допускающих `null`.
- <https://github.com/dotnet/runtime/blob/main/docs/design/coreclr/botr/type-layout.md>
: правила раскладки типов в CLR.
