# Глава 5. Наследование и полиморфизм

> **Что вы изучите:** как работает вызов виртуального метода. Чем `override` отличается от `new`. Как безопасно понижать тип и когда заменить наследование композицией.
>
> **Уровень:** 🔵 средний
>
> **Время:** примерно 80 минут

## Зачем это нужно

Go обходится интерфейсами и встраиванием. C# строит иерархии классов с виртуальными методами. Вызов через базовый тип выбирает реализацию по фактическому типу объекта. Это основа библиотек .NET: `Stream`, `TextWriter`, `Exception`, контроллеры ASP.NET Core.

Ошибка в выборе `override` или `new` меняет результат вызова. Неверное приведение типа даёт исключение в рантайме. Хрупкий базовый класс ломает наследников при каждом изменении. Глава показывает, как компилятор и JIT разрешают вызовы и как проверить поведение.

## Теория

### virtual, override, new, base

`virtual` разрешает переопределение. `override` заменяет реализацию базового метода. `new` скрывает метод базового класса и создаёт независимый метод.

```csharp
class Animal
{
    public virtual string Speak() => "звук животного";
}

class Dog : Animal
{
    public override string Speak() => "гав";
}

class Cat : Animal
{
    // Ключевое слово new подавляет предупреждение о скрытии.
    public new string Speak() => "мяу";
}
```

Вызов через переменную базового типа `Animal` всегда идёт в таблицу методов. Для `Dog` таблица указывает на `Dog.Speak`. Для `Cat` остаётся `Animal.Speak`, потому что `new` не меняет слот.

Проверьте разницу на запускаемом примере.

<!-- runnable -->
```csharp
using System;

class Animal
{
    public virtual string Speak() => "звук животного";
}

class Dog : Animal
{
    public override string Speak() => "гав";
}

class Cat : Animal
{
    // new скрывает метод, но не заменяет его в таблице методов.
    public new string Speak() => "мяу";
}

class Puppy : Dog
{
    // base вызывает реализацию базового класса.
    public override string Speak() => base.Speak() + " и тяв";
}

class Program
{
    static void Main()
    {
        Animal dog = new Dog();
        Animal cat = new Cat();
        Animal puppy = new Puppy();

        Console.WriteLine($"Через базовый тип Dog: {dog.Speak()}");
        Console.WriteLine($"Через базовый тип Cat: {cat.Speak()}");
        Console.WriteLine($"Через базовый тип Puppy: {puppy.Speak()}");
        Console.WriteLine($"Через тип Cat: {((Cat)cat).Speak()}");
        Console.WriteLine($"Через тип Dog: {((Dog)dog).Speak()}");
        Console.WriteLine($"Cat объявляет Speak заново: {typeof(Cat).GetMethod("Speak")!.DeclaringType!.Name}");
        Console.WriteLine($"Animal объявляет Speak: {typeof(Animal).GetMethod("Speak")!.DeclaringType!.Name}");
    }
}
```

```text
Через базовый тип Dog: гав
Через базовый тип Cat: звук животного
Через базовый тип Puppy: гав и тяв
Через тип Cat: мяу
Через тип Dog: гав
Cat объявляет Speak заново: Cat
Animal объявляет Speak: Animal
```

`Cat` вызывает свой метод только через переменную типа `Cat`. Через `Animal` вызов уходит в базовую реализацию. `Puppy` дополняет `Dog.Speak` через `base`.

### abstract и sealed

`abstract` объявляет метод без тела. Производный класс обязан его переопределить. Абстрактный класс нельзя создать напрямую.

```csharp
abstract class Shape
{
    public abstract int Area { get; }
}
```

`sealed` запрещает наследование класса. `sealed override` запрещает дальнейшее переопределение метода.

```csharp
sealed class Circle : Shape
{
    public Circle(int radius) => Radius = radius;

    public int Radius { get; }

    public sealed override int Area => 3 * Radius * Radius;
}
```

`sealed` помогает JIT. Если метод нельзя переопределить, компилятор и JIT заменяют виртуальный вызов прямым. Это убирает поиск в таблице методов.

### Повышение и понижение типа

Повышение типа (upcast) выполняется неявно. Переменная базового типа принимает объект производного типа. Понижение типа (downcast) требует явного приведения.

```csharp
Animal animal = new Dog();   // повышение, безопасно
Dog dog = (Dog)animal;       // понижение, проверка в рантайме
```

Приведение проверяет тип и выбрасывает `InvalidCastException` при несовпадении. Оператор `as` возвращает `null` вместо исключения. Оператор `is` проверяет тип и возвращает `bool`.

```csharp
Animal? maybe = animal as Dog;         // null, если тип не Dog
if (animal is Dog confirmed)           // проверка и присваивание
{
    Console.WriteLine(confirmed.Speak());
}
```

`as` работает только со ссылочными типами и `Nullable<T>`. Для значимого типа применяют `is` с образцом или приведение.

<!-- runnable -->
```csharp
using System;

class Shape
{
    public string Name => GetType().Name;
}

class Circle : Shape
{
}

class Program
{
    static void Main()
    {
        object box = new Circle();
        Shape? viaAs = box as Shape;
        Console.WriteLine($"as для совместимого типа: {viaAs?.Name}");

        object text = "строка";
        Shape? textAsShape = text as Shape;
        Console.WriteLine($"as для несовместимого типа вернул null: {textAsShape is null}");
        try
        {
            Shape forced = (Shape)text;
            Console.WriteLine(forced.Name);
        }
        catch (InvalidCastException)
        {
            Console.WriteLine("Приведение вызвало InvalidCastException");
        }

        if (text is Shape)
        {
            Console.WriteLine("Проверка is пропустила значение");
        }
        else
        {
            Console.WriteLine("Проверка is вернула false");
        }
    }
}
```

```text
as для совместимого типа: Circle
as для несовместимого типа вернул null: True
Приведение вызвало InvalidCastException
Проверка is вернула false
```

Оператор `as` вернул `null` без исключения. Приведение выбросило `InvalidCastException`. Проверка `is` позволила обойти проблему без исключения.

### Сопоставление с образцом

`switch` по типу выбирает ветку по фактическому типу объекта. Образец может проверять свойства.

```csharp
string text = shape switch
{
    Circle { Radius: > 5 } big => $"большой круг {big.Radius}",
    Circle small => $"круг {small.Radius}",
    Rectangle rectangle => $"прямоугольник {rectangle.Width}x{rectangle.Height}",
    _ => "неизвестная фигура",
};
```

Порядок веток важен. Первая подходящая ветка выполняется. Образец `_` перехватывает остальные случаи.

Сопоставление с образцом заменяет цепочку `is` и приведений. Компилятор генерирует проверки `isinst` без лишних приведений.

Пример ниже показывает иерархию фигур, `switch` по типу, `as` и вариацию.

<!-- runnable -->
```csharp
using System;
using System.Collections.Generic;

abstract class Shape
{
    protected Shape(string name) => Name = name;

    public string Name { get; }
    public abstract int Area { get; }
}

class Circle : Shape
{
    public Circle(int radius) : base($"круг r={radius}") => Radius = radius;

    public int Radius { get; }
    public override int Area => 3 * Radius * Radius;
}

class Rectangle : Shape
{
    public Rectangle(int width, int height) : base($"прямоугольник {width}x{height}")
    {
        Width = width;
        Height = height;
    }

    public int Width { get; }
    public int Height { get; }
    public override int Area => Width * Height;
}

class Program
{
    static void Main()
    {
        List<Shape> shapes = new() { new Circle(2), new Rectangle(3, 4), new Circle(10) };

        // Ковариантность: IEnumerable<Shape> принимает List<Circle>.
        List<Circle> circles = new() { new Circle(1) };
        IEnumerable<Shape> asShapes = circles;
        foreach (Shape shape in asShapes)
        {
            Console.WriteLine($"Ковариантность: {shape.Name}");
        }

        foreach (Shape shape in shapes)
        {
            string description = shape switch
            {
                Circle { Radius: > 5 } big => $"{big.Name}: большой круг, площадь {big.Area}",
                Circle circle => $"{circle.Name}: площадь {circle.Area}",
                Rectangle rectangle => $"{rectangle.Name}: площадь {rectangle.Area}",
                _ => "неизвестная фигура",
            };
            Console.WriteLine(description);
        }

        Shape? maybe = shapes[1] as Circle;
        Console.WriteLine($"as для прямоугольника вернул null: {maybe is null}");

        object boxed = shapes[0];
        if (boxed is Circle { Area: > 10 } matching)
        {
            Console.WriteLine($"Совпадение по типу и свойству: {matching.Name}");
        }

        int total = 0;
        foreach (Shape shape in shapes)
        {
            total += shape.Area;
        }
        Console.WriteLine($"Суммарная площадь: {total}");

        // Контравариантность: Action<object> подходит туда, где нужен Action<string>.
        Action<object> print = value => Console.WriteLine($"Контравариантность: {value}");
        Action<string> printText = print;
        printText("строка");
    }
}
```

```text
Ковариантность: круг r=1
круг r=2: площадь 12
прямоугольник 3x4: площадь 12
круг r=10: большой круг, площадь 300
as для прямоугольника вернул null: True
Совпадение по типу и свойству: круг r=2
Суммарная площадь: 324
Контравариантность: строка
```

Ветка `Circle { Radius: > 5 }` проверяет тип и свойство одновременно. Образец `_` получает фигуры без своей ветки. Сумма площадей считается через абстрактное свойство, без приведения.

### Ковариантность и контравариантность

Обобщённые интерфейсы и делегаты помечают параметр типом вариации. `out T` разрешает ковариантность: `IEnumerable<Dog>` подходит вместо `IEnumerable<Animal>`. `in T` разрешает контравариантность: `Action<Animal>` подходит вместо `Action<Dog>`.

| Вариация | Ключ | Направление | Пример |
|---|---|---|---|
| Ковариантность | `out T` | Производный тип в результате | `IEnumerable<out T>` |
| Контравариантность | `in T` | Базовый тип в параметре | `Action<in T>` |
| Инвариантность | без ключа | Без замены | `List<T>` |

`List<T>` инвариантен. `List<Dog>` нельзя передать туда, где ждут `List<Animal>`. Иначе в список собак добавили бы кошку.

Массивы в C# ковариантны, но проверка идёт в рантайме. Запись чужого типа выбрасывает `ArrayTypeMismatchException`. Поэтому массивы не считают безопасным примером вариации.

### Наследование против композиции

Наследование связывает производный класс с устройством базового. Изменение базового метода ломает наследников. Это называют хрупким базовым классом (fragile base class).

Композиция передаёт зависимость через поле или параметр. Класс использует готовый объект, но не наследует его реализацию.

```csharp
// Наследование: ReportService получает все члены Writer.
class ReportService : Writer { }

// Композиция: ReportService вызывает Writer, но не зависит от его иерархии.
class ReportService(Action<string> write)
{
    public void Send(string text) => write(text);
}
```

Применяйте наследование для отношения «является». Применяйте композицию для отношения «использует». Наследование ради повторного использования кода даёт лишние связи.

## Под капотом

### Таблица методов

MethodTable содержит слоты виртуальных методов. При наследовании производный тип копирует таблицу и заменяет нужные слоты. Метод с `new` получает новый слот, но старый остаётся.

| Объявление в Cat | Слот `Speak` родителя | Результат вызова через `Animal` |
|---|---|---|
| `override` | Заменён | `Cat.Speak` |
| `new` | Не изменён | `Animal.Speak` |

```mermaid
flowchart TB
    A["MethodTable Animal: слот Speak -> Animal.Speak"] --> D["MethodTable Dog: слот Speak -> Dog.Speak"]
    A --> C["MethodTable Cat: слот Speak -> Animal.Speak, новый метод Cat.Speak"]
    D --> P["MethodTable Puppy: слот Speak -> Puppy.Speak"]
```

### callvirt и девиртуализация

Компилятор вызывает виртуальный метод инструкцией `callvirt`. Она находит слот по фактическому типу и проверяет объект на `null`.

```text
// Вызов через базовый тип: поиск в таблице методов.
ldloc.0
callvirt instance string Animal::Speak()

// Вызов через тип Cat: метод скрыт, вызов прямой.
ldloc.1
call instance string Cat::Speak()
```

`callvirt` не всегда означает виртуальный вызов. Для `sealed`, для `static` и для невиртуальных методов JIT заменяет вызов прямым адресом. Это девиртуализация. Она убирает поиск в таблице и открывает встраивание метода.

Проверьте признаки метода через рефлексию. Флаг `IsFinal` означает, что метод нельзя переопределить.

<!-- runnable -->
```csharp
using System;
using System.Reflection;

class Animal
{
    public virtual string Speak() => "звук";
}

class Dog : Animal
{
    public override string Speak() => "гав";
}

sealed class Robot : Animal
{
    // sealed override закрывает метод для дальнейшего переопределения.
    public sealed override string Speak() => "бип";
}

class Program
{
    static void Show(MethodInfo method)
    {
        Console.WriteLine($"{method.DeclaringType!.Name}: Virtual={method.IsVirtual}, Final={method.IsFinal}");
    }

    static void Main()
    {
        Show(typeof(Animal).GetMethod("Speak")!);
        Show(typeof(Dog).GetMethod("Speak")!);
        Show(typeof(Robot).GetMethod("Speak")!);
        Console.WriteLine($"Тип Robot закрыт для наследования: {typeof(Robot).IsSealed}");
    }
}
```

```text
Animal: Virtual=True, Final=False
Dog: Virtual=True, Final=False
Robot: Virtual=True, Final=True
Тип Robot закрыт для наследования: True
```

`IsVirtual` остаётся `true` у переопределённого метода. `IsFinal` отличает закрытый метод. JIT видит `IsFinal` и вызывает метод напрямую.

### isinst и castclass

Проверка `is` компилируется в инструкцию `isinst`. Она возвращает объект или `null`. Приведение `(T)` компилируется в `castclass`. Она выбрасывает исключение при несовпадении.

```text
// animal is Dog dog
ldloc.0
isinst Dog
stloc.1

// (Dog)animal
ldloc.0
castclass Dog
```

Оператор `as` тоже использует `isinst` и не выбрасывает исключение. Поэтому `as` дешевле при ожидаемой неудаче, а приведение уместно при нарушении инварианта.

### Таблица методов и Go

Go не имеет наследования. Интерфейс хранит пару «тип, данные» и таблицу методов. C# хранит указатель на MethodTable в заголовке каждого объекта. Поэтому вызов виртуального метода не требует отдельной структуры интерфейса.

## Сравнение с Go и C++

| Свойство | C# | Go | C++ |
|---|---|---|---|
| Полиморфизм | Виртуальные методы классов и интерфейсы | Только интерфейсы | Виртуальные методы |
| Выбор реализации | По фактическому типу | По таблице интерфейса | По vtable |
| Наследование реализации | Есть | Нет, только встраивание | Есть, в том числе множественное |
| Скрытие метода | `new` | Не применимо | Скрытие имени |
| Приведение типа | `is`, `as`, приведение с проверкой | Утверждение типа с паникой | `static_cast`, `dynamic_cast` |
| Вариация обобщений | `out`, `in` | Не применимо к интерфейсам так же | Шаблоны без вариации |

В Go полиморфизм строится на неявной реализации интерфейса. В C# интерфейс реализуют явно, а классы дают ещё и наследование реализации. C++ использует vtable и множественное наследование. C# поддерживает только одиночное наследование классов и множество интерфейсов.

## Ошибки новичков

**Наследник объявил `new` вместо `override`.** Вызов через базовый тип идёт в базовую реализацию. Компилятор предупреждает о скрытии, если не указать `new`. Замените `new` на `override`, если нужна замена поведения.

**Приведение без проверки.** `(Dog)animal` выбрасывает `InvalidCastException`. Проверяйте тип через `is` или применяйте `as` с проверкой на `null`.

**Ожидание `as` для структуры.** `as int` не компилируется. Для значимых типов применяют `is int value` или `int?`.

**Ковариантный массив и запись чужого типа.** `object[]` от `string[]` проходит проверку, но запись `int` выбрасывает `ArrayTypeMismatchException`. Не полагайтесь на ковариантность массивов.

**Наследование ради переиспользования кода.** Наследник зависит от всех защищённых членов базы. Замените наследование композицией, если отношение не «является».

**Абстрактный класс со слишком большим набором обязанностей.** Любое изменение базы затрагивает всех наследников. Делите иерархию по причине изменения.

## Практика

### Задание 1. Вызов через базовый тип

**Цель:** закрепить разницу `override` и `new`.

**Условие:** добавьте класс `Bird` с методом `Speak`. В одном варианте объявите `override`, в другом `new`. Вызовите метод через `Animal` и через `Bird`.

**Критерии приёмки:**

- вызов через `Animal` для `override` возвращает строку `Bird`;
- вызов через `Animal` для `new` возвращает базовую строку;
- вызов через `Bird` в обоих случаях возвращает строку `Bird`.

**Подсказка:** создайте два отдельных класса с разными объявлениями. Сохраните их в переменные типа `Animal`.

<details>
<summary>Решение</summary>

```csharp
class Bird : Animal
{
    public override string Speak() => "чирик";
}

class Penguin : Animal
{
    public new string Speak() => "кря";
}

Animal bird = new Bird();
Animal penguin = new Penguin();

Console.WriteLine(bird.Speak());              // чирик
Console.WriteLine(penguin.Speak());           // звук животного
Console.WriteLine(((Penguin)penguin).Speak()); // кря
```

`Bird` заменяет слот таблицы методов. `Penguin` создаёт новый метод и оставляет слот базового класса.

</details>

### Задание 2. Иерархия фигур

**Цель:** применить `switch` по типам и абстрактный класс.

**Условие:** объявите абстрактный класс `Shape` со свойством `Area`. Добавьте `Circle`, `Rectangle`, `Triangle`. Выведите описание каждой фигуры через `switch`-выражение с образцами типов.

**Критерии приёмки:**

- для треугольника выводится его площадь;
- неизвестный наследник получает строку `неизвестная фигура`;
- сумма площадей считается через базовый тип.

**Подсказка:** площадь треугольника считайте как `width * height / 2` в целых числах.

<details>
<summary>Решение</summary>

```csharp
abstract class Shape
{
    public abstract int Area { get; }
}

class Triangle : Shape
{
    public Triangle(int width, int height)
    {
        Width = width;
        Height = height;
    }

    public int Width { get; }
    public int Height { get; }
    public override int Area => Width * Height / 2;
}

string Describe(Shape shape) => shape switch
{
    Circle circle => $"круг, площадь {circle.Area}",
    Rectangle rectangle => $"прямоугольник, площадь {rectangle.Area}",
    Triangle triangle => $"треугольник, площадь {triangle.Area}",
    _ => "неизвестная фигура",
};
```

Каждая ветка получает типизированную переменную. Приведение внутри ветки не нужно.

</details>

### Задание 3. Композиция вместо наследования

**Цель:** убрать наследование там, где нужна только отправка сообщения.

**Условие:** класс `ReportService` наследует `ConsoleWriter`. Замените наследование композицией: `ReportService` принимает `Action<string>` и вызывает его в методе `Send`.

**Критерии приёмки:**

- `ReportService` не наследует `ConsoleWriter`;
- отправка сообщения вызывает переданный делегат;
- тест подставляет свой делегат и получает текст.

**Подсказка:** объявите поле или параметр первичного конструктора. Вызовите делегат в `Send`.

<details>
<summary>Решение</summary>

```csharp
sealed class ReportService(Action<string> write)
{
    public void Send(string text) => write(text);
}

var messages = new List<string>();
var service = new ReportService(messages.Add);

service.Send("отчёт готов");
Console.WriteLine(string.Join(", ", messages));
```

`ReportService` больше не зависит от иерархии писателей. Любой делегат с нужной сигнатурой подходит.

</details>

## Вопросы для самопроверки

1. Почему вызов через `Animal` для метода с `new` попадает в базовую реализацию?
2. Что делает `sealed override` и почему это помогает JIT?
3. Чем `isinst` отличается от `castclass`?
4. Когда `as` не подходит для понижения типа?
5. Почему `List<T>` инвариантен, а `IEnumerable<T>` ковариантен?
6. Когда наследование уместнее композиции?

## Что дальше

- [Глава 6. Интерфейсы, делегаты, события](06-interfaces-delegates-events.md) показывает полиморфизм без наследования.
- [Глава 4. Классы, структуры, записи](04-classes-structs-records.md) объясняет устройство объекта и MethodTable.
- [Глава 12. async/await под капотом](../part-5-concurrency/12-async-await.md) использует те же таблицы методов для конечных автоматов.

## Источники

- [Наследование (руководство по C#)](https://learn.microsoft.com/dotnet/csharp/fundamentals/object-oriented/inheritance) — базовые правила и примеры.
- [Полиморфизм](https://learn.microsoft.com/dotnet/csharp/fundamentals/object-oriented/polymorphism) — виртуальные методы и переопределение.
- [Сопоставление с образцом](https://learn.microsoft.com/dotnet/csharp/fundamentals/functional/pattern-matching) — типы, свойства, `switch`-выражения.
- [Вариация в обобщённых интерфейсах](https://learn.microsoft.com/dotnet/csharp/programming-guide/concepts/covariance-contravariance/) — `in` и `out`.
- [JIT: документация по устройству](https://github.com/dotnet/runtime/tree/main/docs/design/coreclr/jit) — как JIT убирает виртуальные вызовы и встраивает методы.
- [ECMA-335, раздел о вызове методов](https://ecma-international.org/publications-and-standards/standards/ecma-335/) — `call` и `callvirt` в IL.
