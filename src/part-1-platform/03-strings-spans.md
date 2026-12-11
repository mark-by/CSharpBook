# Глава 3. Строки, Span<T>, кодировки

> **Что вы изучите:** устройство строки UTF-16. Неизменяемость и
> интернирование. Срезы без аллокаций через `ReadOnlySpan<char>`. Ошибки
> обрезки UTF-8.
>
> **Уровень:** 🔵 средний
>
> **Время:** примерно 80 минут

## Зачем это нужно

Строки занимают значительную часть памяти сервисов. Разбор ответа, журнала или строки
запроса легко умножает аллокации: каждый `Substring` создаёт новый объект. В Go срез строки
дёшев, поэтому привычный стиль разбора в C# даёт неожиданный расход памяти.

Вторая тема: кодировки. Строка .NET хранит UTF-16, а сеть и файлы обычно содержат UTF-8. На
границе возникают ошибки: обрезанный многобайтный символ, неверная длина строки, сравнение с
учётом региональных правил. Эти ошибки воспроизводятся примерами, а не только описываются.

## Теория

### Строка как UTF-16

Тип `string` хранит последовательность единиц UTF-16. Свойство `Length` возвращает число
этих единиц, а не число символов Unicode. Символ вне базовой многоязычной плоскости занимает
две единицы: суррогатную пару.

Строка неизменяема. После создания содержимое не меняется, поэтому ссылку можно передавать
между потоками без копирования. Операция `a += b` создаёт новую строку, а не изменяет
старую.

Для работы с настоящими символами Unicode применяют `Rune`. Перечисление рун раскодирует
суррогатные пары:

<!-- runnable -->
```csharp
string greeting = "Привет, Go!";
Console.WriteLine($"Length: {greeting.Length}");

string emoji = "A\uD83D\uDE00B";
Console.WriteLine($"С эмодзи Length: {emoji.Length}");
Console.WriteLine($"Рун: {emoji.EnumerateRunes().Count()}");
foreach (var rune in emoji.EnumerateRunes())
{
    Console.WriteLine($"Руна U+{rune.Value:X4}, UTF-16 единиц: {rune.Utf16SequenceLength}");
}

char[] chars = ['П', 'р', 'и', 'в', 'е', 'т'];
string dynamic = new string(chars);
Console.WriteLine($"Ссылка равна литералу: {ReferenceEquals(dynamic, "Привет")}");
Console.WriteLine($"После Intern: {ReferenceEquals(string.Intern(dynamic), "Привет")}");
Console.WriteLine($"Пустые строки: {ReferenceEquals(string.Empty, "")}");
```

Вывод:

```text
Length: 11
С эмодзи Length: 4
Рун: 3
Руна U+0041, UTF-16 единиц: 1
Руна U+1F600, UTF-16 единиц: 2
Руна U+0042, UTF-16 единиц: 1
Ссылка равна литералу: False
После Intern: True
Пустые строки: True
```

Интернирование хранит один экземпляр строки в пуле. Литералы интернируются компилятором.
Строка, построенная во время выполнения, попадает в пул только через `string.Intern`. Пул
живёт до конца процесса, поэтому не интернируйте пользовательский ввод: память не
освободится.

### Сравнение строк

Оператор `==` сравнивает строки порядково, без региональных правил. Для явного выбора правил
применяют `string.Equals` и перечисление `StringComparison`.

| Правило | Когда применять |
|---|---|
| `Ordinal` | идентификаторы, пути, протокольные поля |
| `OrdinalIgnoreCase` | то же без учёта регистра |
| `CurrentCulture` | текст для пользователя в текущей культуре |
| `InvariantCulture` | текст с постоянными региональными правилами |

Для машинных данных выбирайте порядковое сравнение. Оно быстрее и не зависит от настроек
операционной системы.

Форматирование чисел тоже зависит от культуры. Явно передавайте
`CultureInfo.InvariantCulture` для журналов, протоколов и машинных файлов:

<!-- runnable -->
```csharp
using System.Globalization;

Console.WriteLine($"== : {"Order" == "order"}");
Console.WriteLine($"OrdinalIgnoreCase: {string.Equals("Order", "order", StringComparison.OrdinalIgnoreCase)}");
Console.WriteLine($"EndsWith: {"report.TXT".EndsWith(".txt", StringComparison.OrdinalIgnoreCase)}");
Console.WriteLine($"Ordinal: {string.Equals("Order", "order", StringComparison.Ordinal)}");

double value = double.Parse("1.5", CultureInfo.InvariantCulture);
Console.WriteLine($"Parse: {value.ToString(CultureInfo.InvariantCulture)}");
Console.WriteLine($"Формат: {value.ToString("F2", CultureInfo.InvariantCulture)}");
Console.WriteLine($"Create: {string.Create(CultureInfo.InvariantCulture, $"{value * 2:F1}")}");
```

Вывод:

```text
== : False
OrdinalIgnoreCase: True
EndsWith: True
Ordinal: False
Parse: 1.5
Формат: 1.50
Create: 3.0
```

### Построение строк

`StringBuilder` накапливает текст в изменяемом буфере. Он нужен для циклов и пошаговой
сборки, а не для одного сложения: одиночное `a + b` компилятор переводит в `string.Concat`.

Интерполяция строк в современном C# не обязана создавать промежуточные строки. Компилятор
вызывает `DefaultInterpolatedStringHandler`, который заполняет буфер через `AppendLiteral` и
`AppendFormatted`. Перегрузка `string.Create` с `IFormatProvider` использует этот механизм и
задаёт культуру явно.

<!-- runnable -->
```csharp
using System.Runtime.CompilerServices;
using System.Text;

var builder = new StringBuilder(capacity: 32);
builder.Append("order").Append('=').Append(42).Append(';');
Console.WriteLine($"StringBuilder: {builder}");

var handler = new DefaultInterpolatedStringHandler(literalLength: 9, formattedCount: 2);
handler.AppendLiteral("sum=");
handler.AppendFormatted(6);
handler.AppendLiteral(", ok=");
handler.AppendFormatted(true);
Console.WriteLine($"Обработчик: {handler.ToStringAndClear()}");

ReadOnlySpan<char> span = "order=42;user=ada".AsSpan();
int separator = span.IndexOf('=');
ReadOnlySpan<char> key = span[..separator];
ReadOnlySpan<char> value = span[(separator + 1)..];
int end = value.IndexOf(';');
value = value[..end];
Console.WriteLine($"Ключ: {key.ToString()}, значение: {value.ToString()}");
Console.WriteLine($"Число: {int.Parse(value)}");
```

Вывод:

```text
StringBuilder: order=42;
Обработчик: sum=6, ok=True
Ключ: order, значение: 42
Число: 42
```

`int.Parse` принимает `ReadOnlySpan<char>`. Число разобрано без создания подстроки.

### Span, Memory и буферы

`Span<T>` это представление непрерывной памяти: указатель и длина. Он не владеет памятью и
не копирует её. `ReadOnlySpan<T>` запрещает запись.

`Span<T>` объявлен как `ref struct`. Такой тип живёт только на стеке: его нельзя сделать
полем класса, элементом массива или захватить в лямбду. Ограничение гарантирует, что
представление не переживёт память, на которую указывает. `Memory<T>` решает обратную задачу.
Его можно хранить в куче и передавать в асинхронные методы. `Span` получают внутри
синхронного участка через `memory.Span`.

| Тип | Владение памятью | Можно хранить в куче | Назначение |
|---|---|---|---|
| `Span<T>` | нет | нет | синхронная обработка буфера |
| `ReadOnlySpan<T>` | нет | нет | чтение строк и массивов |
| `Memory<T>` | нет | да | передача буфера между асинхронными вызовами |
| `T[]` | да | да | владение массивом |
| `ArrayPool<T>` | аренда | да | повторное использование массивов |

`stackalloc` размещает буфер на стеке. Он подходит для небольших временных буферов. Большой
размер приводит к переполнению стека.

### UTF-8 и ошибки обрезки

Кодировка UTF-8 использует от одного до четырёх байтов на руну. Обрезка массива байтов по
произвольной границе разрывает последовательность. Декодер по умолчанию заменяет
повреждённую последовательность символом `U+FFFD`.

Литерал `u8` создаёт `ReadOnlySpan<byte>` с данными UTF-8 на этапе компиляции. Строка при
этом не создаётся.

<!-- runnable -->
```csharp
using System.Text;

string text = "Привет";
byte[] utf8 = Encoding.UTF8.GetBytes(text);
Console.WriteLine($"Байт UTF-8: {utf8.Length}, символов UTF-16: {text.Length}");

byte[] truncated = utf8[..^1];
Console.WriteLine($"Обрезано байт: {truncated.Length}");
Console.WriteLine($"Декодирование обрезанного: {Encoding.UTF8.GetString(truncated)}");

ReadOnlySpan<byte> literal = "Привет"u8;
Console.WriteLine($"u8-литерал байт: {literal.Length}");

Span<char> buffer = stackalloc char[6];
for (int i = 0; i < buffer.Length; i++)
{
    buffer[i] = (char)('а' + i);
}

Console.WriteLine($"stackalloc: {new string(buffer)}");

var pool = System.Buffers.ArrayPool<char>.Shared;
char[] rented = pool.Rent(16);
try { Console.WriteLine($"Арендованный буфер: {rented.Length}"); }
finally { pool.Return(rented); }
```

Вывод:

```text
Байт UTF-8: 12, символов UTF-16: 6
Обрезано байт: 11
Декодирование обрезанного: Приве
u8-литерал байт: 12
stackalloc: абвгде
Арендованный буфер: 16
```

Шесть кириллических рун заняли 12 байт в UTF-8, но шесть единиц UTF-16. Обрезка одного байта
уничтожила последнюю букву: декодер напечатал ``.

`ArrayPool<T>` возвращает массив не меньше запрошенного размера. Буфер обязательно
возвращают через `Return`, иначе пул теряет смысл. Перед повторным использованием секретных
данных массив очищают: `pool.Return(rented, clearArray: true)`.

## Под капотом

### Раскладка строки

На 64-разрядном процессе строка выглядит так:

| Смещение | Содержимое |
|---|---|
| −8 | указатель на таблицу методов |
| 0 | заголовок объекта |
| 8 | длина в единицах UTF-16, `int` |
| 12 | первый символ |
| далее | остальные символы и завершающий `\0` |

Завершающий ноль нужен для совместимости с неуправляемым кодом. В `Length` он не входит.
Строка из двух символов занимает 32 байта. Сюда входят 12 байт служебных данных, 4 байта
символов и 2 байта завершения. Остальное занимает заполнение до кратности 8.

### Почему Substring выделяет память

`Substring` копирует символы в новый объект. `AsSpan().Slice` меняет только указатель и
длину. Замер подтверждает разницу:

<!-- runnable -->
```csharp
const int iterations = 10_000;
string text = "order=42;user=ada;comment=привет";

long before = GC.GetAllocatedBytesForCurrentThread();
int length = 0;
for (int i = 0; i < iterations; i++)
{
    string slice = text.Substring(6, 2);
    length += slice.Length;
}

long substringBytes = GC.GetAllocatedBytesForCurrentThread() - before;
Console.WriteLine($"Substring: {substringBytes} байт, на итерацию {substringBytes / iterations}");

before = GC.GetAllocatedBytesForCurrentThread();
for (int i = 0; i < iterations; i++)
{
    ReadOnlySpan<char> slice = text.AsSpan().Slice(6, 2);
    length += slice.Length;
}

long spanBytes = GC.GetAllocatedBytesForCurrentThread() - before;
Console.WriteLine($"AsSpan().Slice: {spanBytes} байт");
Console.WriteLine($"Контрольная длина: {length}");
```

Вывод:

```text
Substring: 320000 байт, на итерацию 32
AsSpan().Slice: 0 байт
Контрольная длина: 40000
```

32 байта на итерацию это новая строка из двух символов. Срез не выделяет ничего.

```mermaid
flowchart LR
    subgraph Heap[Управляемая куча]
        S["string: MethodTable, заголовок, Length, o r d e r = 4 2"]
        N["Substring: новая строка 4 2"]
    end
    subgraph Stack[Стек потока]
        P["ReadOnlySpan: указатель на '4', длина 2"]
    end
    P --> S
    N -. копия символов .-> S
```

### Ограничения ref struct

Правило «`Span` только на стеке» проверяет компилятор. Следующие конструкции не
компилируются:

```csharp
// Ошибка: ref struct не может быть полем класса.
sealed class Holder
{
    public Span<byte> Data;
}

// Ошибка: Span нельзя сохранить через await.
async Task<int> ReadAsync(Memory<byte> buffer)
{
    // Span<byte> span = buffer.Span;
    // await Task.Delay(1);
    // return span.Length;
    await Task.Yield();
    return buffer.Length;
}
```

Причина в безопасности: срез может указывать на `stackalloc`-буфер, который исчезает при
выходе из метода. `Memory<T>` хранит ссылку на владельца памяти, поэтому его время жизни
контролирует сборщик мусора.

### Интернирование и производительность

Пул интернирования это таблица строк с блокировками при обращении. Сравнение интернированных
строк можно ускорить сравнением ссылок, но обращение к пулу тоже стоит времени. Применяйте
его для небольшого набора повторяющихся констант, например имён заголовков, а не для всего
входящего текста.

## Сравнение с Go и C++

| Свойство | Go | C++ | C# |
|---|---|---|---|
| Кодировка строки | UTF-8, байты | зависит от типа, чаще UTF-8 или `wchar_t` | UTF-16 |
| Изменяемость | строка неизменяема | `std::string` изменяема | `string` неизменяема |
| Длина | число байт | число элементов `char` или `wchar_t` | число единиц UTF-16 |
| Дешёвый срез | встроенный `s[i:j]` | `std::string_view` | `ReadOnlySpan<char>` |
| Подстрока с копией | нет отдельной операции | `substr` копирует | `Substring` копирует |
| Символ Unicode | `rune` | зависит от библиотеки | `Rune` |

Практический вывод для Go-разработчика: `text[a:b]` в Go соответствует
`text.AsSpan()[a..b]`, а не `Substring`. Для C++: `ReadOnlySpan<char>` играет роль
`std::string_view`, но компилятор C# запрещает сохранять его в куче.

## Ошибки новичков

1. `Length` строки с эмодзи больше ожидаемого.
   Причина: суррогатные пары занимают две единицы UTF-16.
   Исправление: считайте руны через `EnumerateRunes`.
2. Текст заканчивается символом ``.
   Причина: массив UTF-8 обрезан внутри последовательности.
   Исправление: обрезайте по границе руны, а не по номеру байта.
3. Сравнение строк ведёт себя по-разному на разных машинах.
   Причина: использованы региональные правила.
   Исправление: для машинных данных задайте `Ordinal` или `OrdinalIgnoreCase`.
4. Число печатается с запятой вместо точки.
   Причина: текущая культура применяется к форматированию.
   Исправление: передайте `CultureInfo.InvariantCulture`.
5. Поле типа `Span<byte>` не компилируется.
   Причина: `ref struct` нельзя хранить в куче.
   Исправление: храните `Memory<byte>`. Открывайте `Span` внутри метода.
6. `string.Intern` увеличивает потребление памяти.
   Причина: интернированные строки не освобождаются до конца процесса.
   Исправление: ограничьте набор интернируемых значений.
7. После `ArrayPool.Return` данные прочитаны повторно.
   Причина: возвращённый массив может быть выдан другому коду.
   Исправление: не обращайтесь к массиву после возврата.

## Практика

### Задание 1. Разбор пары без аллокаций

**Цель:** научиться резать строку срезами.

**Условие:** дана строка `timeout=250`. Разделите её на ключ и значение через `ReadOnlySpan<char>`. Разберите значение как `int`. Выведите ключ и число.

**Критерии приёмки:**

- вывод содержит строку `Ключ: timeout`;
- вывод содержит строку `Значение: 250`;
- в решении нет вызовов `Substring` и `Split`.

**Подсказка:** используйте `IndexOf` на срезе и диапазоны.

<details>
<summary>Решение</summary>

```csharp
ReadOnlySpan<char> pair = "timeout=250".AsSpan();
int separator = pair.IndexOf('=');
ReadOnlySpan<char> key = pair[..separator];
ReadOnlySpan<char> value = pair[(separator + 1)..];
Console.WriteLine($"Ключ: {key}");
Console.WriteLine($"Значение: {int.Parse(value)}");
```

`Console.WriteLine` имеет перегрузку для `ReadOnlySpan<char>`, поэтому даже печать ключа не
требует новой строки.

</details>

### Задание 2. Замер двух способов среза

**Цель:** закрепить измерение аллокаций на строках.

**Условие:** повторите замер `Substring` против `AsSpan().Slice` на 1000 итерациях для
строки `abcdefgh` и среза длиной 2.

**Критерии приёмки:**

- `Substring` выделяет 32000 байт на 64-разрядном процессе;
- срез выделяет 0 байт;
- программа печатает оба числа.

**Подсказка:** сложите длины срезов, чтобы цикл не был выброшен оптимизацией.

<details>
<summary>Решение</summary>

```csharp
const int iterations = 1000;
string text = "abcdefgh";
long before = GC.GetAllocatedBytesForCurrentThread();
int length = 0;
for (int i = 0; i < iterations; i++)
{
    length += text.Substring(2, 2).Length;
}

Console.WriteLine($"Substring: {GC.GetAllocatedBytesForCurrentThread() - before}");
before = GC.GetAllocatedBytesForCurrentThread();
for (int i = 0; i < iterations; i++)
{
    length += text.AsSpan().Slice(2, 2).Length;
}

Console.WriteLine($"Span: {GC.GetAllocatedBytesForCurrentThread() - before}");
Console.WriteLine($"Длина: {length}");
```

Строка из двух символов занимает 32 байта, поэтому итог 32000. Второй цикл работает с
указателем и длиной, аллокаций нет.

</details>

### Задание 3. Безопасная обрезка UTF-8

**Цель:** научиться не разрывать последовательности UTF-8.

**Условие:** строка `Привет` кодируется в 12 байт. Обрежьте её до 11 байт так, чтобы
декодирование не давало символа замены. Выведите результат.

**Критерии приёмки:**

- программа печатает `Приве` без символа ``;
- обрезка выполняется по границе руны;
- решение работает для любой границы от 0 до 12.

**Подсказка:** идите по рунам и суммируйте `Utf8SequenceLength`.

<details>
<summary>Решение</summary>

```csharp
using System.Text;

const int limit = 11;
string text = "Привет";
int allowed = 0;
foreach (var rune in text.EnumerateRunes())
{
    if (allowed + rune.Utf8SequenceLength > limit)
    {
        break;
    }

    allowed += rune.Utf8SequenceLength;
}

byte[] utf8 = Encoding.UTF8.GetBytes(text);
Console.WriteLine(Encoding.UTF8.GetString(utf8, 0, allowed));
```

Руна `т` занимает два байта. Лимит 11 байт не вмещает её целиком, поэтому допустимая длина
равна 10 байтам и печатается `Приве`.

</details>

### Задание 4. Инвариантное форматирование

**Цель:** закрепить явную культуру при форматировании.

**Условие:** выведите число `12.5` в формате с двумя дробными цифрами через `string.Create`
и через `ToString`. Оба результата должны быть независимы от текущей культуры.

**Критерии приёмки:**

- обе строки равны `12.50`;
- в обоих вызовах передан `CultureInfo.InvariantCulture`;
- программа завершается с кодом 0.

**Подсказка:** используйте спецификатор `F2`.

<details>
<summary>Решение</summary>

```csharp
using System.Globalization;

double value = 12.5;
string first = string.Create(CultureInfo.InvariantCulture, $"{value:F2}");
string second = value.ToString("F2", CultureInfo.InvariantCulture);
Console.WriteLine(first);
Console.WriteLine(second);
```

`string.Create` заполняет итоговый буфер напрямую. `ToString` форматирует само число. Обе
перегрузки принимают поставщика формата.

</details>

### Задание 5. Подсчёт слов без аллокаций

**Цель:** самостоятельно написать разбор текста на срезах.

**Условие:** напишите метод `CountWords`, который принимает `ReadOnlySpan<char>` и считает
слова, разделённые пробелами. Докажите замером, что 10 000 вызовов для строки `one two three
four` не выделяют память.

**Критерии приёмки:**

- для строки `one two three four` метод возвращает 4;
- для пустого среза метод возвращает 0;
- для среза `  one  two ` метод возвращает 2;
- замер после разогрева показывает 0 байт.

**Подсказка:** используйте `Trim` на срезе и `IndexOf(' ')`.

<details>
<summary>Решение</summary>

```csharp
const int iterations = 10_000;
string text = "one two three four";
Console.WriteLine(CountWords(text));
Console.WriteLine(CountWords(ReadOnlySpan<char>.Empty));
Console.WriteLine(CountWords("  one  two "));

for (int i = 0; i < iterations; i++) CountWords(text); // Разогрев JIT перед замером.
long before = GC.GetAllocatedBytesForCurrentThread();
int total = 0;
for (int i = 0; i < iterations; i++)
{
    total += CountWords(text);
}

Console.WriteLine($"Байт: {GC.GetAllocatedBytesForCurrentThread() - before}");
Console.WriteLine($"Контроль: {total}");

static int CountWords(ReadOnlySpan<char> text)
{
    int count = 0;
    while (true)
    {
        ReadOnlySpan<char> rest = text.TrimStart();
        if (rest.IsEmpty)
        {
            return count;
        }

        count++;
        int separator = rest.IndexOf(' ');
        text = separator < 0 ? ReadOnlySpan<char>.Empty : rest[separator..];
    }
}
```

Все операции меняют только границы среза. Новых строк и массивов нет, поэтому замер печатает `Байт: 0`. Если видно небольшое число, увеличьте разогрев: в замер попала разовая работа JIT, а не метод `CountWords`.

</details>

## Вопросы для самопроверки

1. Почему `Length` не равен числу символов Unicode?
2. Чем `Substring` отличается от `AsSpan().Slice` по памяти и по времени жизни
результата?
3. Почему `Span<T>` нельзя сохранить в поле класса, а `Memory<T>` можно?
4. Что делает декодер UTF-8 с повреждённой последовательностью по умолчанию?
5. Когда `OrdinalIgnoreCase` предпочтительнее `CurrentCultureIgnoreCase`?
6. Почему интернирование пользовательского ввода приводит к росту памяти?
7. Что компилятор генерирует для интерполированной строки вместо `string.Format`?
8. Какие два обязательства возникают при аренде массива из `ArrayPool<T>`?

## Что дальше

- [Глава 7. Обобщения и коллекции](../part-3-generics-data/07-generics-collections.md)
показывает, как специализация обобщений убирает лишние аллокации.
- [Глава 10. Сборка мусора](../part-5-concurrency/10-gc.md) объясняет стоимость
выделенных строк и больших буферов.
- [Приложение B. Глоссарий](../appendix/b-glossary.md) содержит определения
`Span<T>`, `Rune` и интернирования.

## Источники

- <https://learn.microsoft.com/dotnet/standard/base-types/string-vs-stringbuilder>
: неизменяемость строк и применение `StringBuilder`.
- <https://learn.microsoft.com/dotnet/standard/base-types/string-comparison>
: правила сравнения и выбор `StringComparison`.
- <https://learn.microsoft.com/dotnet/standard/base-types/character-encoding-introduction>
: UTF-16, UTF-8, руны и суррогатные пары.
- <https://learn.microsoft.com/dotnet/api/system.span-1> : устройство и
ограничения `Span<T>`.
- <https://learn.microsoft.com/dotnet/standard/memory-and-spans/memory-t-usage-guidelines>
: правила работы с `Memory<T>`.
- <https://learn.microsoft.com/dotnet/api/system.buffers.arraypool-1> : аренда и
возврат массивов.
- <https://learn.microsoft.com/dotnet/csharp/language-reference/proposals/csharp-10.0/improved-interpolated-strings>
: обработчики интерполированных строк.
- <https://learn.microsoft.com/dotnet/csharp/language-reference/builtin-types/reference-types#utf-8-string-literals>
: литералы `u8`.
