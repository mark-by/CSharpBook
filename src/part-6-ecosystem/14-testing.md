# Глава 14. Тестирование и качество кода

> **Что вы изучите:** xUnit, фикстуры и параллельный запуск, `dotnet test`.
> Тест-двойники и интеграционные тесты ASP.NET Core. `TimeProvider` и
> `BenchmarkDotNet`. Анализаторы, `dotnet format` и сбор покрытия.
>
> **Уровень:** 🔵 средний.
>
> **Время:** 120 минут.

## Зачем это нужно

В Go тесты встроены в язык: `go test` находит функции `TestXxx` и запускает
их. В C# тестовый фреймворк это отдельный пакет, а запуск выполняет
`dotnet test`.

Знание xUnit мало. Важнее граница теста: что подменять, а что проверять
по-настоящему. Плохой тест закрепляет реализацию и мешает рефакторингу.
Хороший тест проверяет наблюдаемое поведение.

## Теория

### xUnit: атрибуты и структура теста

Тест это метод с атрибутом `[Fact]`. Параметризованный тест имеет атрибут
`[Theory]` и наборы данных `[InlineData]`. xUnit создаёт экземпляр класса
на каждый тест. Поэтому тесты в одном классе не делят состояние.

| Атрибут | Назначение |
|---|---|
| `[Fact]` | один тест без параметров |
| `[Theory]` | тест с наборами входных данных |
| `[InlineData(...)]` | набор данных в атрибуте |
| `IClassFixture<T>` | общий объект на класс тестов |
| `[Collection]` | группа классов с общими ресурсами |
| `[Trait("Category", "...")]` | метка для фильтра |

```csharp
public class Ports
{
    [Fact]
    public void ZeroIsValid() => Assert.True(0 is >= 0 and <= 65535);

    [Theory]
    [InlineData(80, true)]
    [InlineData(65536, false)]
    public void PortIsInRange(int value, bool expected) =>
        Assert.Equal(expected, value is >= 0 and <= 65535);
}
```

Один тест проверяет один сценарий. Наборы `[InlineData]` описывают классы
эквивалентности одного поведения.

### Assert и сообщения

Класс `Assert` содержит проверки: `Equal`, `NotEqual`, `True`, `False`, `Null`,
`NotNull`, `Throws<T>`, `Contains`, `Matches`. Метод `Throws<T>` проверяет тип
исключения и возвращает его.

```csharp
ArgumentOutOfRangeException exception =
    Assert.Throws<ArgumentOutOfRangeException>(() => ParsePort(70000));
Assert.Equal("value", exception.ParamName);
```

Своё сообщение передают последним аргументом. Оно помогает в CI без отладчика.

### Структура решения

Тестовый проект ссылается на проверяемую библиотеку и содержит пакеты xUnit:

```xml
<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup>
    <TargetFramework>net10.0</TargetFramework>
    <IsPackable>false</IsPackable>
  </PropertyGroup>
  <ItemGroup>
    <PackageReference Include="Microsoft.NET.Test.Sdk" Version="17.14.1" />
    <PackageReference Include="xunit" Version="2.9.3" />
    <PackageReference Include="xunit.runner.visualstudio" Version="3.1.4" />
  </ItemGroup>
  <ItemGroup>
    <ProjectReference Include="../Calc/Calc.csproj" />
  </ItemGroup>
</Project>
```

`dotnet test` собирает решения и запускает тестовые сборки. Фильтр выбирает
тесты по имени, классу или метке: `dotnet test --filter "FullyQualifiedName~Ports"`.
Операторы `&`, `|`, `!` объединяют условия.

### Фикстуры и общие ресурсы

`IClassFixture<T>` создаёт общий объект на класс. `ICollectionFixture<T>`
создаёт общий объект на группу классов с атрибутом `[Collection]`.

```csharp
public sealed class TemporaryFolder : IDisposable
{
    public string Path { get; } = Directory.CreateTempSubdirectory("tests-").FullName;
    public void Dispose() => Directory.Delete(Path, recursive: true);
}

[CollectionDefinition("files")]
public sealed class FileCollection : ICollectionFixture<TemporaryFolder> { }

[Collection("files")]
public class ExportTests(TemporaryFolder folder)
{
    [Fact]
    public void WritesFile() => Assert.True(Directory.Exists(folder.Path));
}
```

Фикстура создаётся один раз и живёт до конца прогона. Классы одной коллекции
не выполняются параллельно.

### Параллельный запуск

xUnit запускает разные коллекции параллельно. Тесты одного класса входят
в одну коллекцию по умолчанию. Если тест пишет в общий файл или базу, возникает
гонка. Параллельностью управляет `xunit.runner.json`.

### Тест-двойники

Тест-двойник заменяет реальную зависимость. Виды двойников различаются
по назначению:

| Вид | Что делает |
|---|---|
| заглушка (stub) | возвращает заданные значения |
| подделка (fake) | простая рабочая реализация, например словарь вместо базы |
| шпион (spy) | записывает вызовы для проверки |
| макет (mock) | проверяет ожидания по вызовам |

`NSubstitute` создаёт двойника из интерфейса:

```csharp
var repository = Substitute.For<IOrderRepository>();
repository.FindAsync(orderId, Arg.Any<CancellationToken>())
    .Returns(new Order(orderId, total: 100m));

var service = new OrderService(repository);
Order? order = await service.GetAsync(orderId);

await repository.Received(1).FindAsync(orderId, Arg.Any<CancellationToken>());
```

Подмена вредит, когда тест проверяет взаимодействие вместо результата.
Проверка `Received(1)` закрепляет число вызовов. После кэширования она падает,
хотя поведение осталось верным. Заменяйте внешние границы: сеть, время,
файловую систему.

### TimeProvider вместо DateTime.Now

`TimeProvider` абстрагирует часы. Код принимает её через конструктор, тест
подставляет управляемые часы. Пример проверяет истечение записи кэша
без ожидания.

<!-- runnable -->
```csharp
DateTimeOffset start = new(2026, 1, 1, 12, 0, 0, TimeSpan.Zero);
ManualTimeProvider time = new(start);
Cache cache = new(time, TimeSpan.FromMinutes(5));

cache.Set("ключ", "значение");
Console.WriteLine($"Сразу: {cache.Get("ключ") ?? "нет"}");

time.Advance(TimeSpan.FromMinutes(4));
Console.WriteLine($"Через 4 минуты: {cache.Get("ключ") ?? "нет"}");

time.Advance(TimeSpan.FromMinutes(2));
Console.WriteLine($"Через 6 минут: {cache.Get("ключ") ?? "нет"}");

public sealed class ManualTimeProvider : TimeProvider
{
    private DateTimeOffset now;

    public ManualTimeProvider(DateTimeOffset start) => now = start;

    public override DateTimeOffset GetUtcNow() => now;

    public void Advance(TimeSpan delta) => now += delta;
}

public sealed class Cache
{
    private readonly TimeProvider time;
    private readonly TimeSpan lifetime;
    private readonly Dictionary<string, (string Value, DateTimeOffset ExpiresAt)> entries = [];

    public Cache(TimeProvider time, TimeSpan lifetime)
    {
        this.time = time;
        this.lifetime = lifetime;
    }

    public void Set(string key, string value) =>
        entries[key] = (value, time.GetUtcNow() + lifetime);

    public string? Get(string key)
    {
        if (!entries.TryGetValue(key, out var entry))
            return null;

        return time.GetUtcNow() < entry.ExpiresAt ? entry.Value : null;
    }
}
```

```text
Сразу: значение
Через 4 минуты: значение
Через 6 минут: нет
```

Пакет `Microsoft.Extensions.TimeProvider.Testing` содержит `FakeTimeProvider`,
который управляет и таймерами.

### Табличные тесты

`Theory` и `InlineData` заменяют таблицу случаев. Тот же приём работает
в обычной программе: массив случаев и цикл. Пример печатает результат
для каждой границы.

<!-- runnable -->
```csharp
(int Input, int Expected, bool Throws)[] cases =
[
    (0, 0, false),
    (80, 80, false),
    (443, 443, false),
    (65536, 0, true),
    (-1, 0, true),
];

foreach (var testCase in cases)
{
    try
    {
        int port = ParsePort(testCase.Input);
        Console.WriteLine($"вход {testCase.Input}: порт {port}");
    }
    catch (ArgumentOutOfRangeException)
    {
        Console.WriteLine($"вход {testCase.Input}: исключение ArgumentOutOfRangeException");
    }
}

static int ParsePort(int value) =>
    value is >= 0 and <= 65535 ? value : throw new ArgumentOutOfRangeException(nameof(value));
```

```text
вход 0: порт 0
вход 80: порт 80
вход 443: порт 443
вход 65536: исключение ArgumentOutOfRangeException
вход -1: исключение ArgumentOutOfRangeException
```

Таблица фиксирует классы эквивалентности: нижнюю границу, типичные значения,
значения за верхней границей и отрицательное число. Случайные значения
не проверяют границу.

### Интеграционные тесты ASP.NET Core

`WebApplicationFactory<T>` запускает приложение в памяти и даёт `HttpClient`.
Тест проверяет конвейер целиком: маршрутизацию, привязку, сериализацию,
коды ответов.

```csharp
public class OrdersApiTests(WebApplicationFactory<Program> factory)
    : IClassFixture<WebApplicationFactory<Program>>
{
    [Fact]
    public async Task GetOrderReturnsNotFound()
    {
        HttpClient client = factory.CreateClient();

        HttpResponseMessage response = await client.GetAsync("/orders/unknown");

        Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);
    }
}
```

Класс `Program` в minimal API делают доступным объявлением
`public partial class Program { }` в конце файла. Фабрика подменяет сервисы
через `WithWebHostBuilder`.

### Бенчмарки

`BenchmarkDotNet` измеряет время и аллокации. Отдельный проект содержит
класс с методами `[Benchmark]`:

```csharp
[MemoryDiagnoser]
public class ConcatBenchmarks
{
    [Benchmark]
    public string WithPlus() => "a" + "b" + "c";

    [Benchmark]
    public string WithJoin() => string.Join("", "a", "b", "c");
}
```

Запуск выполняет `BenchmarkRunner.Run<ConcatBenchmarks>()`. Библиотека
прогревает код, делает итерации и считает статистику. `MemoryDiagnoser`
добавляет колонки с аллокациями.

### Анализ кода и форматирование

Анализаторы Roslyn проверяют код при сборке. Правила настраивают в
`.editorconfig`:

```ini
[*.cs]
dotnet_diagnostic.CA2007.severity = warning
csharp_style_namespace_declarations = file_scoped:warning
```

Уровень `error` превращает нарушение в ошибку сборки. Флаг
`TreatWarningsAsErrors` делает ошибками все предупреждения.
`dotnet format` исправляет форматирование и стилевые замечания.

Покрытие собирают через coverlet:

Покрытие собирают командой `dotnet test --collect:"XPlat Code Coverage"`.
coverlet пишет файл `coverage.cobertura.xml`. Фактический вывод запуска:

```text
Passed!  - Failed:     0, Passed:     3, Skipped:     0, Total:     3, Duration: 10 ms - Calc.Tests.dll (net10.0)
```

Покрытие это метрика, а не цель: сто процентов не гарантируют проверку поведения.

## Под капотом

### Как xUnit обнаруживает тесты

Средство запуска не знает имена тестов заранее. Оно загружает сборку и
обходит типы рефлексией. Пример показывает упрощённый обход: свой атрибут,
поиск методов, вызов и отчёт.

<!-- runnable -->
```csharp
using System.Reflection;

int passedCount = 0;
int failedCount = 0;

foreach (Type type in typeof(Program).Assembly.GetTypes())
{
    foreach (MethodInfo method in type.GetMethods(BindingFlags.Public | BindingFlags.Static))
    {
        if (method.GetCustomAttribute<FactAttribute>() is null)
            continue;

        try
        {
            method.Invoke(null, null);
            passedCount++;
            Console.WriteLine($"PASS {type.Name}.{method.Name}");
        }
        catch (TargetInvocationException exception)
        {
            failedCount++;
            Console.WriteLine($"FAIL {type.Name}.{method.Name}: {exception.InnerException?.Message}");
        }
    }
}

Console.WriteLine($"Итог: {passedCount} пройдено, {failedCount} провалено");

public sealed class FactAttribute : Attribute
{
}

public static class Assert
{
    public static void Equal(int expected, int actual)
    {
        if (expected != actual)
            throw new Exception($"ожидалось {expected}, получено {actual}");
    }
}

public static class Calculator
{
    public static int Add(int left, int right) => left + right;
}

public static class CalculatorTests
{
    [Fact]
    public static void AddsPositiveNumbers() => Assert.Equal(5, Calculator.Add(2, 3));

    [Fact]
    public static void AddsNegativeNumbers() => Assert.Equal(0, Calculator.Add(-2, 2));

    [Fact]
    public static void FailsOnWrongExpectation() => Assert.Equal(1, Calculator.Add(2, 2));
}
```

```text
PASS CalculatorTests.AddsPositiveNumbers
PASS CalculatorTests.AddsNegativeNumbers
FAIL CalculatorTests.FailsOnWrongExpectation: ожидалось 1, получено 4
Итог: 2 пройдено, 1 провалено
```

Настоящий xUnit добавляет к этому экземпляр класса на тест, поддержку
`Theory`, таймауты, отчётность и изоляцию по коллекциям. Схема та же:
атрибут, рефлексия, вызов, перехват исключения.

### Изоляция и стоимость запуска

xUnit создаёт новый экземпляр тестового класса на каждый тест, статическое
состояние сохраняется. Общие статические ресурсы выносят в фикстуру или
коллекцию. Мелкие тесты в одном процессе дешевле отдельных процессов.
Интеграционные тесты с базой дороже: поднимайте базу один раз на коллекцию.

### Влияние сборки мусора на замеры

GC работает в фоне и может запуститься во время замера. Поэтому
`BenchmarkDotNet` делит время на итерации, отбрасывает выбросы и считает
доверительный интервал. `MemoryDiagnoser` читает счётчики аллокаций через
`GC.GetAllocatedBytesForCurrentThread`.

```mermaid
flowchart LR
    A[dotnet test] --> B[сборка решения]
    B --> C[загрузка тестовой сборки]
    C --> D[рефлексия: типы и атрибуты]
    D --> E[случаи Theory]
    E --> F[очередь по коллекциям]
    F --> G[параллельный запуск]
    G --> H[отчёт и код возврата]
```

## Сравнение с Go и C++

| Понятие | Go | C# и xUnit |
|---|---|---|
| Обнаружение тестов | имя `TestXxx`, `go test` | атрибуты и рефлексия |
| Параметры | подтесты `t.Run` | `[Theory]` и `[InlineData]` |
| Изоляция | функции в пакете | экземпляр класса на тест |
| Общие ресурсы | `TestMain` | фикстуры и коллекции |
| Запуск | `go test ./...` | `dotnet test` |
| Фильтр | `-run` с регулярным выражением | `--filter` по имени и метке |
| Бенчмарки | `testing.B` | `BenchmarkDotNet` |
| Покрытие | `go test -cover` | coverlet |

В Go табличные тесты пишут вручную: срез структур и `t.Run`. В xUnit ту же
роль играет `Theory`. Go запускает тесты отдельными процессами, xUnit держит
их в одном процессе и изолирует коллекциями. В C++ стандартного фреймворка
нет: берут GoogleTest или Catch2.

## Ошибки новичков

**Делят состояние между тестами.** Статический список наполняется в одном
тесте и проверяется в другом. Выносите состояние в фикстуру.

**Ставят `DateTime.Now` в код.** Тест зависит от календаря и часового пояса.
Принимайте `TimeProvider` и подставляйте управляемые часы.

**Гонятся за покрытием.** Тесты без проверок выполняют строки, но не ловят
ошибки.

**Замеряют без прогрева.** Первый вызов включает JIT и искажает время.
Используйте `BenchmarkDotNet`.

## Практика

### Задание 1. Проверить истечение кэша через TimeProvider

**Цель:** заменить системное время управляемым и проверить границу.

**Условие:** реализуйте кэш с временем жизни записи. Передайте время через
`TimeProvider`. Проверьте состояние записи до истечения срока и после.

**Критерии приёмки:**

- через 4 минуты при сроке 5 минут запись возвращается;
- через 6 минут запись отсутствует;
- код не вызывает `DateTime.Now` и `DateTime.UtcNow`;
- программа завершается с кодом 0.

**Подсказка:** переопределите `GetUtcNow()` в наследнике `TimeProvider`
и добавьте метод сдвига времени.

<details>
<summary>Решение</summary>

```csharp
DateTimeOffset start = new(2026, 1, 1, 12, 0, 0, TimeSpan.Zero);
ManualTimeProvider time = new(start);
Cache cache = new(time, TimeSpan.FromMinutes(5));

cache.Set("ключ", "значение");
time.Advance(TimeSpan.FromMinutes(4));
Console.WriteLine($"Через 4 минуты: {cache.Get("ключ") ?? "нет"}");
time.Advance(TimeSpan.FromMinutes(2));
Console.WriteLine($"Через 6 минут: {cache.Get("ключ") ?? "нет"}");

public sealed class ManualTimeProvider : TimeProvider
{
    private DateTimeOffset now;
    public ManualTimeProvider(DateTimeOffset start) => now = start;
    public override DateTimeOffset GetUtcNow() => now;
    public void Advance(TimeSpan delta) => now += delta;
}
```

Кэш хранит момент истечения и сравнивает его с текущим временем из
`TimeProvider`.

</details>

### Задание 2. Написать табличный тест границы диапазона

**Цель:** закрепить граничные значения таблицей случаев.

**Условие:** напишите функцию проверки номера порта. Проверьте значения `0`,
`80`, `65535`, `65536` и `-1`. Для недопустимых значений ожидайте
`ArgumentOutOfRangeException`.

**Критерии приёмки:**

- `0`, `80` и `65535` принимаются;
- для `65536` и `-1` выбрасывается `ArgumentOutOfRangeException`;
- таблица содержит все пять случаев.

**Подсказка:** используйте шаблон `value is >= 0 and <= 65535`.

<details>
<summary>Решение</summary>

```csharp
(int Input, bool Valid)[] cases =
[
    (0, true),
    (80, true),
    (65535, true),
    (65536, false),
    (-1, false),
];

foreach (var testCase in cases)
{
    bool valid = testCase.Input is >= 0 and <= 65535;
    Console.WriteLine($"вход {testCase.Input}: {valid}");
}
```

Граница `65535` включена, `65536` уже нет. Отрицательное значение проверяет
нижнюю границу.

</details>

### Задание 3. Собрать мини-фреймворк обнаружения тестов

**Цель:** понять, как средство запуска находит тесты.

**Условие:** создайте атрибут `FactAttribute`, класс с методами, помеченными
этим атрибутом, и раннер. Раннер обходит типы сборки, вызывает методы
и печатает `PASS` или `FAIL` с сообщением.

**Критерии приёмки:**

- раннер находит три помеченных метода;
- один метод намеренно падает, раннер печатает `FAIL`;
- итоговая строка содержит число пройденных и проваленных тестов.

**Подсказка:** используйте `Assembly.GetTypes()`, `GetMethods` и
`GetCustomAttribute<FactAttribute>()`. Исключение метода приходит внутри
`TargetInvocationException`.

<details>
<summary>Решение</summary>

```csharp
using System.Reflection;

int passed = 0;
int failed = 0;

foreach (Type type in typeof(Program).Assembly.GetTypes())
{
    foreach (MethodInfo method in type.GetMethods(BindingFlags.Public | BindingFlags.Static))
    {
        if (method.GetCustomAttribute<FactAttribute>() is null)
            continue;

        try
        {
            method.Invoke(null, null);
            passed++;
            Console.WriteLine($"PASS {type.Name}.{method.Name}");
        }
        catch (TargetInvocationException exception)
        {
            failed++;
            Console.WriteLine($"FAIL {method.Name}: {exception.InnerException?.Message}");
        }
    }
}

Console.WriteLine($"Итог: {passed} пройдено, {failed} провалено");
```

Атрибут `FactAttribute`, класс `CalculatorTests` с методами `Adds` и `Fails`
и проверки повторяют пример раздела «Под капотом». Раннер повторяет главную
идею xUnit: атрибут помечает метод, рефлексия находит его, вызов изолируется
перехватом исключения.

</details>

## Вопросы для самопроверки

1. Чем `[Fact]` отличается от `[Theory]` в отчёте о запуске?
2. Зачем xUnit создаёт новый экземпляр класса на каждый тест?
3. Чем `IClassFixture<T>` отличается от `ICollectionFixture<T>`?
4. Почему классы одной коллекции не выполняются параллельно?

## Что дальше

В следующей главе разобран ASP.NET Core: хост, контейнер зависимостей и конвейер
обработки запроса. См. [Глава 15](../part-7-aspnet/15-aspnet-core-basics.md).
Устройство сборки и NuGet разобрано в [Главе 13](13-assemblies-nuget.md).

## Источники

- [Unit testing C# with xUnit](https://learn.microsoft.com/dotnet/core/testing/unit-testing-csharp-with-xunit).
- [xUnit documentation](https://xunit.net/docs/getting-started/netcore/cmdline):
  атрибуты, фикстуры, параллельный запуск.
- [`dotnet test`](https://learn.microsoft.com/dotnet/core/tools/dotnet-test):
  запуск и фильтры.
- [NSubstitute](https://nsubstitute.github.io/): тест-двойники.
- [Integration tests in ASP.NET Core](https://learn.microsoft.com/aspnet/core/test/integration-tests):
  `WebApplicationFactory`.
- [TimeProvider](https://learn.microsoft.com/dotnet/api/system.timeprovider).
- [BenchmarkDotNet](https://benchmarkdotnet.org/articles/overview.html):
  замеры и `MemoryDiagnoser`.
- [Code coverage](https://learn.microsoft.com/dotnet/core/testing/unit-testing-code-coverage).
