# Глава 7. Обобщения и коллекции

> **Что вы изучите:** как обобщения работают в среде выполнения. Какие
> ограничения задают операции. Как устроены `List<T>` и `Dictionary<TKey,TValue>`.
>
> **Уровень:** 🔵 средний
>
> **Время:** примерно 70 минут

## Зачем это нужно

В Go вы привыкли к `[]T` и `map[K]V`: простые структуры без наследования и
скрытого кода. В C# коллекцию строят из классов, интерфейсов и обобщений.
Одни коллекции хранят данные в массиве, другие в связном списке, третьи в
хеш-таблице. Выбор меняет скорость и память.

Обобщения дают типобезопасность без упаковки. `List<int>` хранит числа в
массиве `int[]`. Необобщённый `ArrayList` хранит `object` и упаковывает каждое
число. Разница видна по аллокациям.

Устройство коллекций отвечает на практические вопросы. Почему `Capacity`
прыгает через четыре? Почему поиск в словаре замедлился? Почему порядок обхода
нельзя считать стабильным?

## Теория

### Зачем нужны обобщения

Обобщённый тип принимает параметр типа. `List<T>` работает с любым `T`, но код
компилируется один раз. Компилятор проверяет типы на этапе сборки. Среда
выполнения создаёт отдельные реализации там, где это нужно.

Три свойства важны для C#: проверка типов на этапе компиляции, отсутствие
упаковки для значимых типов и сохранение типа в рантайме. Последнее называют
реификацией. В Java параметры типов стирают, поэтому `List<int>` там нет.

### Ограничения типа

Ограничение `where T : ...` задаёт операции, доступные для `T`. Без ограничения
параметр типа работает как `object`.

| Ограничение | Смысл | Что доступно |
|---|---|---|
| `class` | ссылочный тип | сравнение с `null` |
| `struct` | значимый тип | запрет `null`, нет упаковки |
| `unmanaged` | значимый тип без ссылок | указатели, `sizeof`, `stackalloc` |
| `notnull` | ненулевой тип | анализ nullable ссылок |
| `new()` | конструктор без параметров | `new T()` |
| `Base` | базовый класс | члены `Base` |
| `IInterface` | интерфейс | члены интерфейса |
| `U` | другой параметр типа | связь параметров |

Ограничения комбинируют. Порядок фиксирован: сначала `class` или `struct`,
потом базовый класс, потом интерфейсы, в конце `new()`.

```csharp
public static T Create<T>() where T : class, IDisposable, new()
{
    return new T();
}
```

`notnull` не проверяют в рантайме, он влияет на анализ nullable ссылок.
`unmanaged` разрешает `sizeof(T)` и работу с указателями: `sizeof` доступен в
методе `SizeOf<T>() where T : unmanaged`.

### default(T) и значения по умолчанию

`default(T)` возвращает нулевое значение типа: `null` для ссылок, нули для
структур. В C# 7.1 доступна краткая форма `default`.

```csharp
T value = default;      // null или нули
int number = default;   // 0
```

Без ограничения `class` прямое сравнение `value == null` не компилируется.
Проверку делают через `EqualityComparer<T>.Default.Equals(value, default)`.

### Реификация

Реификация означает, что обобщённый тип существует в рантайме как настоящий
тип. `List<int>` и `List<string>` это разные типы, у каждого свои статические
поля и методы.

CLR генерирует машинный код по трём правилам:

- для каждого значимого типа создают отдельный код;
- для ссылочных типов используют общий код;
- статические поля существуют для каждой закрытой реализации.

### List<T>

`List<T>` хранит элементы в массиве `T[]`. Поле `_size` хранит число элементов,
поле `_items` хранит массив, свойство `Capacity` показывает длину массива.

При добавлении сверх `Capacity` список создаёт массив большего размера и
копирует элементы. Ёмкость растёт удвоением. Первое добавление выделяет массив
на четыре элемента.

<!-- runnable -->
```csharp
var list = new List<int>();
int lastCapacity = list.Capacity;
Console.WriteLine($"старт: Capacity={lastCapacity}");

for (int i = 0; i < 20; i++)
{
    list.Add(i);
    if (list.Capacity == lastCapacity)
    {
        continue;
    }

    Console.WriteLine($"Count={list.Count} Capacity={list.Capacity}");
    lastCapacity = list.Capacity;
}
```

```text
старт: Capacity=0
Count=1 Capacity=4
Count=5 Capacity=8
Count=9 Capacity=16
Count=17 Capacity=32
```

Индексатор `list[i]` работает за O(1): проверка границ и чтение из массива.
Вставка в середину `Insert` работает за O(n): элементы справа сдвигаются.
Удаление из середины также O(n).

Если число элементов известно заранее, задайте ёмкость в конструкторе:
`new List<int>(10_000)` выделяет массив один раз. `List<T>` не потокобезопасен.
Одновременная запись из двух потоков портит состояние.

### Dictionary<TKey,TValue>

Словарь это хеш-таблица с цепочками в массивах. Внутри два массива: `_buckets`
и `_entries`. Первый хранит индекс первой записи цепочки. Второй хранит записи
с полями `hashCode`, `next`, `key`, `value`.

Поиск вычисляет хеш ключа, берёт номер бакета и идёт по цепочке. Ключи
сравнивает `EqualityComparer<TKey>.Default`. Плохая функция `GetHashCode`
сводит цепочки к одному бакету, и поиск работает за O(n).

<!-- runnable -->
```csharp
var dictionary = new Dictionary<BadKey, int>();
for (int i = 0; i < 8; i++)
{
    dictionary[new BadKey(i)] = i;
}

Console.WriteLine($"вставка: сравнений {BadKey.EqualsCalls}, хешей {BadKey.HashCalls}");

BadKey.EqualsCalls = 0;
dictionary.TryGetValue(new BadKey(0), out int value);
Console.WriteLine($"поиск первого: сравнений {BadKey.EqualsCalls}, значение {value}");

BadKey.EqualsCalls = 0;
dictionary.TryGetValue(new BadKey(7), out value);
Console.WriteLine($"поиск последнего: сравнений {BadKey.EqualsCalls}, значение {value}");

readonly struct BadKey : IEquatable<BadKey>
{
    public static int EqualsCalls;
    public static int HashCalls;
    private readonly int _value;

    public BadKey(int value) => _value = value;

    public bool Equals(BadKey other)
    {
        EqualsCalls++;
        return _value == other._value;
    }

    public override bool Equals(object? obj) => obj is BadKey other && Equals(other);

    public override int GetHashCode()
    {
        HashCalls++;
        return 1; // все ключи в одном бакете
    }
}
```

```text
вставка: сравнений 28, хешей 8
поиск первого: сравнений 8, значение 0
поиск последнего: сравнений 1, значение 7
```

Первый вставленный ключ лежит в конце цепочки, поэтому его поиск перебирает
все восемь записей. Последний ключ оказывается первым.

Ключ должен быть неизменяемым по полям, участвующим в хеше. Если изменить поле
после вставки, хеш изменится. Запись останется в старом бакете, и поиск её не
найдёт.

### HashSet, Queue, Stack, LinkedList

`HashSet<T>` повторяет устройство словаря без значений. Операции `Add`,
`Contains`, `Remove` в среднем O(1). Множество удобно для проверки уникальности.

`Queue<T>` хранит элементы в кольцевом массиве: `Enqueue` добавляет в конец,
`Dequeue` снимает из начала. Обе операции амортизированно O(1). `Stack<T>`
добавляет и снимает с конца за O(1).

`LinkedList<T>` хранит двусвязный список узлов. Вставка рядом с известным узлом
работает за O(1) и не копирует элементы. Доступ по индексу идёт за O(n).
Пример считает перемещения при вставке в начало.

<!-- runnable -->
```csharp
const int Count = 1000;
var list = new List<int>();
var linked = new LinkedList<int>();
long moved = 0;

for (int i = 0; i < Count; i++)
{
    moved += list.Count;
    list.Insert(0, i);
    linked.AddFirst(i);
}

Console.WriteLine($"List<T>: сдвинуто элементов {moved}");
Console.WriteLine($"LinkedList<T>: сдвинуто элементов 0, узлов {linked.Count}");
```

```text
List<T>: сдвинуто элементов 499500
LinkedList<T>: сдвинуто элементов 0, узлов 1000
```

На практике `List<T>` часто быстрее даже на вставках. Массив лежит непрерывно,
кэш процессора работает эффективно. Связный список прыгает по куче и тратит
память на два указателя. Берите `LinkedList<T>` при частых вставках и удалениях
по известному узлу.

### Неизменяемые и замороженные коллекции

`System.Collections.Immutable` содержит неизменяемые коллекции. Операция
возвращает новую коллекцию и не меняет исходную. Внутри используется структура
с общими частями, поэтому копирование дешевле полного.

```csharp
using System.Collections.Immutable;

ImmutableList<int> first = ImmutableList.Create(1, 2, 3);
ImmutableList<int> second = first.Add(4); // first не изменился
```

`FrozenDictionary<TKey,TValue>` и `FrozenSet<T>` создают один раз и только
читают. При создании среда выполнения строит структуру под конкретные ключи,
чтение идёт быстрее, чем у `Dictionary`. Изменить замороженную коллекцию нельзя.

### ConcurrentDictionary

`ConcurrentDictionary<TKey,TValue>` рассчитан на параллельные чтение и запись.
Он делит данные на сегменты и блокирует сегмент, а не всю таблицу. Методы
`GetOrAdd` и `AddOrUpdate` выполняют операцию атомарно. Делегат в `GetOrAdd`
может выполниться несколько раз при гонке. Результат сохраняют один, но
побочные эффекты делегата повторяются.

### Равенство и хеширование

Словарь и множество сравнивают ключи по контракту из двух методов. `Equals`
отвечает, равны ли объекты. `GetHashCode` возвращает одинаковое число для равных
объектов. Обратное неверно: разные объекты могут иметь одинаковый хеш, это
коллизия.

`EqualityComparer<T>.Default` выбирает реализацию по порядку: `IEquatable<T>`,
переопределённый `object.Equals`, сравнение ссылок. Для структур без
`IEquatable<T>` сравнение идёт через рефлексию и упаковку. Поэтому структуру-ключ
снабжают `IEquatable<T>` и `GetHashCode`.

```csharp
public readonly record struct Point(int X, int Y);
```

`record struct` генерирует `Equals` и `GetHashCode` по полям. Изменяемая
структура или класс в ключе опасны: хеш меняется, запись теряется.

### Array.Sort

`Array.Sort` и `List<T>.Sort` применяют интроспективную сортировку. Алгоритм
начинает с быстрой сортировки, переключается на пирамидальную при глубокой
рекурсии и на вставки для малых участков. Сложность O(n log n). Сортировка
нестабильна, равные элементы могут поменять порядок.

## Под капотом

### Реификация в CLR

CLR создаёт тип для каждой закрытой реализации. `List<int>` и `List<string>`
имеют разные MethodTable и статические поля. Счётчик ниже это показывает.

<!-- runnable -->
```csharp
Counter<int>.Increment();
Counter<int>.Increment();
Counter<string>.Increment();

Console.WriteLine($"Counter<int>: {Counter<int>.Count}");
Console.WriteLine($"Counter<string>: {Counter<string>.Count}");
Console.WriteLine($"Counter<long>: {Counter<long>.Count}");
Console.WriteLine($"типы различны: {typeof(Counter<int>) != typeof(Counter<string>)}");

static class Counter<T>
{
    public static int Count;
    public static void Increment() => Count++;
}
```

```text
Counter<int>: 2
Counter<string>: 1
Counter<long>: 0
типы различны: True
```

Для ссылочных типов CLR разделяет машинный код: `List<string>` и `List<object>`
выполняют одни инструкции, указатели имеют одинаковый размер. Для `List<int>`
нужен отдельный код: элементы лежат без указателей, JIT оптимизирует доступ под
размер `int`.

### Раскладка List<T>

`List<T>` содержит массив `_items`, число `_size` и версию `_version`. Версия
меняется при каждой модификации. Перечислитель сравнивает версию и бросает
`InvalidOperationException`, если коллекцию изменили во время обхода.

| Поле | Тип | Назначение |
|---|---|---|
| `_items` | `T[]` | массив элементов |
| `_size` | `int` | число добавленных элементов |
| `_version` | `int` | счётчик изменений |

При росте список копирует элементы в новый массив вдвое большего размера.
Старый массив остаётся мусором до сборки. Миллион `Add` без начальной ёмкости
создаёт около двадцати промежуточных массивов. Индексатор проверяет границу по
`_size`, а не по `Capacity`.

### Устройство Dictionary

Вставка проходит шаги:

```mermaid
flowchart TD
    A["Add или индексатор"] --> B["Вычислить хеш ключа"]
    B --> C{"Есть запись в free list?"}
    C -->|да| D["Взять запись из free list"]
    C -->|нет| E{"Есть место в entries?"}
    E -->|нет| F["Resize: массив вдвое больше, пересчёт бакетов"]
    E -->|да| G["Взять следующую запись"]
    D --> H["Записать hash, key, value"]
    F --> H
    G --> H
    H --> I["Вставить в начало цепочки бакета"]
```

Удаление не сдвигает массив. Запись помечают флагом удаления и добавляют в
список свободных индексов. Следующая вставка использует её повторно. Поэтому
словарь не сжимается после удаления.

`Resize` выделяет новые массивы и строит цепочки заново. Это дорогая операция,
её избегают начальной ёмкостью.

### Порядок перечисления

Порядок обхода `Dictionary` не гарантирован контрактом. Сейчас элементы идут в
порядке вставки, пока не было удалений. После удаления новая запись занимает
место из free list, и порядок меняется. Для стабильного порядка сортируйте ключи
или берите `SortedDictionary<TKey,TValue>` на красном-чёрном дереве.

`HashSet<T>` ведёт себя так же. `Queue<T>` и `Stack<T>` порядок гарантируют:
первый вошёл, первый вышел, и последний вошёл, первый вышел.

### Интерфейсные вызовы в обобщённом коде

Вызов через интерфейс в обобщённом коде компилятор оформляет как `constrained
call`. JIT знает конкретный тип `T` и выбирает реализацию. Для структуры вызов
идёт напрямую, без упаковки.

```csharp
public static T Max<T>(T left, T right) where T : IComparable<T>
{
    return left.CompareTo(right) >= 0 ? left : right;
}
```

При `Max(3, 5)` JIT подставляет `int.CompareTo` и передаёт значения по ссылке.
При `Max("a", "b")` вызов идёт через интерфейс, потому что `string` это класс.

### Упаковка и её отсутствие

Обобщённая коллекция хранит значимые типы без упаковки. `ArrayList` хранит
`object` и упаковывает каждый элемент. `List<int>(10_000)` не выделяет память
при `Add`, а `ArrayList` создаёт объект для каждого числа. На 10 000 элементов
выходит 240 000 байт на 64-битной платформе. Проверить это можно через
`GC.GetAllocatedBytesForCurrentThread()` вокруг цикла `Add`.

## Сравнение с Go и C++

| Свойство | Go | C# | C++ |
|---|---|---|---|
| Полиморфизм | обобщения с 1.18 | реификация | шаблоны, мономорфизация |
| Код для значимых типов | общий | отдельный для каждого типа | отдельный для реализации |
| Статическое поле по типу | нет | есть для закрытой реализации | есть для экземпляра шаблона |
| Список | `[]T` с `len` и `cap` | `List<T>` с `Capacity` | `std::vector<T>` |
| Словарь | `map[K]V` | `Dictionary<K,V>` | `std::unordered_map` |

В Go ограничения описывают множества типов (`~int`, объединения). В C#
ограничение задаёт операции и наследование. Шаблоны C++ разворачивают код в
каждой единице трансляции и проверяют его при подстановке. Обобщения C#
проверяют ограничения на этапе компиляции и сохраняют тип в метаданных.

## Ошибки новичков

**Мутабельный ключ в словаре.** Симптом: ключ добавлен, но `TryGetValue`
возвращает `false`. Причина: поле ключа изменили после вставки. Исправление:
сделайте ключ неизменяемым.

**Слабый `GetHashCode`.** Симптом: словарь замедляется с ростом данных.
Причина: все ключи в одном бакете. Исправление: `HashCode.Combine` по полям
равенства.

**Рост без ёмкости.** Симптом: лишние аллокации при заполнении. Причина: список
перевыделяет массив. Исправление: передайте ожидаемое число в конструктор.

**Ожидание порядка от словаря.** Симптом: тест падает после удаления элемента.
Причина: порядок обхода не гарантирован. Исправление: сортируйте результат.

**Структура без `IEquatable<T>` в ключе.** Симптом: поиск медленный. Причина:
компаратор по умолчанию использует рефлексию и упаковку. Исправление:
реализуйте интерфейс или объявите `record struct`.

## Практика

### Задание 1. Показать рост ёмкости

**Цель:** увидеть удвоение массива у `List<T>`.

**Условие:** создайте пустой `List<int>`. Добавьте 40 элементов по одному.
Печатайте строку `Count=N Capacity=M` при каждом изменении `Capacity`.

**Критерии приёмки:**

- первая строка после старта: `Count=1 Capacity=4`;
- при 33 элементах печатается `Count=33 Capacity=64`;
- программа завершается с кодом 0.

**Подсказка:** запоминайте прошлое значение `Capacity`. Сравнивайте его
после `Add`.

<details>
<summary>Решение</summary>

```csharp
var list = new List<int>();
int lastCapacity = list.Capacity;

for (int i = 0; i < 40; i++)
{
    list.Add(i);
    if (list.Capacity != lastCapacity)
    {
        Console.WriteLine($"Count={list.Count} Capacity={list.Capacity}");
        lastCapacity = list.Capacity;
    }
}
```

Ёмкость растёт степенями двойки, начиная с четырёх.

</details>

### Задание 2. Исправить хеш ключа

**Цель:** заменить константный хеш на распределённый.

**Условие:** в примере с `BadKey` замените `GetHashCode` на `HashCode.Combine`.
Вставьте 8 ключей. Найдите первый. Выведите число сравнений.

**Критерии приёмки:**

- поиск первого ключа выполняет не больше 2 сравнений;
- значение равно `0`;
- программа завершается с кодом 0.

**Подсказка:** `HashCode.Combine(_value)` распределяет ключи по бакетам.

<details>
<summary>Решение</summary>

```csharp
var dictionary = new Dictionary<GoodKey, int>();
for (int i = 0; i < 8; i++)
{
    dictionary[new GoodKey(i)] = i;
}

GoodKey.EqualsCalls = 0;
bool found = dictionary.TryGetValue(new GoodKey(0), out int value);
Console.WriteLine($"найдено: {found}, значение {value}, сравнений {GoodKey.EqualsCalls}");

readonly struct GoodKey : IEquatable<GoodKey>
{
    public static int EqualsCalls;
    private readonly int _value;

    public GoodKey(int value) => _value = value;

    public bool Equals(GoodKey other)
    {
        EqualsCalls++;
        return _value == other._value;
    }

    public override bool Equals(object? obj) => obj is GoodKey other && Equals(other);

    public override int GetHashCode() => HashCode.Combine(_value);
}
```

Разные ключи получают разные бакеты, поэтому успешный поиск делает одно
сравнение.

</details>

### Задание 3. Счётчик на каждую реализацию

**Цель:** проверить, что статическое поле обобщённого типа своё у каждой
закрытой реализации.

**Условие:** объявите класс `Registry<T>` со статическим полем `Created` и
методом `Register`. Вызовите `Register` дважды для `int`, один раз для `string`.
Выведите значения для `int`, `string`, `double`.

**Критерии приёмки:**

- для `int` выводится `2`;
- для `string` выводится `1`;
- для `double` выводится `0`.

**Подсказка:** обращайтесь к полю через `Registry<int>.Created`.

<details>
<summary>Решение</summary>

```csharp
Registry<int>.Register();
Registry<int>.Register();
Registry<string>.Register();

Console.WriteLine($"int: {Registry<int>.Created}");
Console.WriteLine($"string: {Registry<string>.Created}");
Console.WriteLine($"double: {Registry<double>.Created}");

static class Registry<T>
{
    public static int Created;
    public static void Register() => Created++;
}
```

Каждая закрытая реализация получает собственную копию статического поля.

</details>

### Задание 4. Подсчёт частот

**Цель:** применить `Dictionary<TKey,TValue>` для подсчёта.

**Условие:** дан массив `["a", "b", "a", "c", "a", "b"]`. Подсчитайте
частоты. Выведите пары в порядке убывания частоты. При равенстве сортируйте
по слову.

**Критерии приёмки:**

- вывод начинается со строки `a 3`;
- вторая строка `b 2`;
- третья строка `c 1`.

**Подсказка:** соберите `Dictionary<string,int>`. Затем примените
`OrderByDescending` и `ThenBy`.

<details>
<summary>Решение</summary>

```csharp
string[] words = ["a", "b", "a", "c", "a", "b"];
var counts = new Dictionary<string, int>();

foreach (string word in words)
{
    counts.TryGetValue(word, out int count);
    counts[word] = count + 1;
}

foreach (var pair in counts.OrderByDescending(p => p.Value).ThenBy(p => p.Key))
{
    Console.WriteLine($"{pair.Key} {pair.Value}");
}
```

`TryGetValue` избегает двух поисков и исключения при отсутствии ключа.

</details>

## Вопросы для самопроверки

1. Чем `List<int>` отличается от `ArrayList` по устройству хранения?
2. Почему статическое поле обобщённого класса существует для каждой закрытой
   реализации?
3. Какой контракт связывает `Equals` и `GetHashCode`?
4. Что произойдёт с ключом словаря, если изменить поле после вставки?
5. Почему порядок обхода словаря нельзя считать частью контракта?
6. Зачем `List<T>` хранит поле версии?
7. Когда `LinkedList<T>` выигрывает у `List<T>`, а когда проигрывает?
8. Чем `FrozenDictionary` отличается от `ImmutableDictionary`?

## Что дальше

- [Глава 8. LINQ, итераторы, отложенное выполнение](08-linq-iterators.md)
  объясняет обход коллекций запросами.
- [Глава 9. Исключения и освобождение ресурсов](../part-4-reliability/09-exceptions-dispose.md)
  разбирает ошибки, которые бросают коллекции.
- [Глава 2. Типы, память, упаковка](../part-1-platform/02-types-and-memory.md)
  объясняет упаковку из примера с `ArrayList`.

## Источники

- [Generics in .NET](https://learn.microsoft.com/dotnet/standard/generics/)
  — реификация и ограничения.
- [Constraints on type parameters](https://learn.microsoft.com/dotnet/csharp/programming-guide/generics/constraints-on-type-parameters)
  — полный список ограничений.
- [List<T> source](https://github.com/dotnet/runtime/blob/main/src/libraries/System.Private.CoreLib/src/System/Collections/Generic/List.cs)
  — поля, рост ёмкости, индексатор.
- [Dictionary<TKey,TValue> source](https://github.com/dotnet/runtime/blob/main/src/libraries/System.Private.CoreLib/src/System/Collections/Generic/Dictionary.cs)
  — бакеты, записи, перехеширование.
- [EqualityComparer<T>](https://learn.microsoft.com/dotnet/api/system.collections.generic.equalitycomparer-1)
  — выбор компаратора по умолчанию.
- [System.Collections.Frozen](https://learn.microsoft.com/dotnet/api/system.collections.frozen)
  — замороженные коллекции.
- [Array.Sort](https://learn.microsoft.com/dotnet/api/system.array.sort)
  — интроспективная сортировка.
