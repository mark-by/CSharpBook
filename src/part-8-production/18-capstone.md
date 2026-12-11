# Глава 18. Итоговый проект

> **Что вы изучите:** как собрать из тем курса одно решение: библиотеку, API и тесты. Как довести его до пакета в локальном источнике.
>
> **Уровень:** 🟡 продвинутый
>
> **Время:** примерно 6 часов

## Зачем это нужно

Отдельные главы объясняют механизмы, но рабочий сервис собирают из них
вместе. Итоговый проект соединяет домен, хранение, HTTP, тесты и
наблюдаемость. Проект повторяет задачу: API хранит заказы.

## Теория

### Состав решения

Решение содержит три проекта. Границы проектов задают зависимости: API
ссылается на библиотеку, тесты ссылаются на оба проекта.

| Проект | Ответственность | Зависимости |
|---|---|---|
| `Course.Orders` | домен, контракт, бизнес-правила | только BCL |
| `Course.Orders.Api` | HTTP, EF Core, DI, наблюдаемость | `Course.Orders`, ASP.NET Core |
| `Course.Orders.Tests` | модульные и интеграционные тесты | оба проекта, `xunit` |

Библиотека не знает про ASP.NET Core и EF Core.

### Домен заказа

Недопустимый переход возвращает ошибку, а не меняет данные молча.

```mermaid
stateDiagram-v2
    [*] --> New
    New --> Paid: оплата
    New --> Cancelled: отмена
    Paid --> Shipped: отгрузка
    Paid --> Cancelled: отмена
    Shipped --> [*]
    Cancelled --> [*]
```

Переходы задаёт одна таблица внутри типа заказа.

<!-- runnable -->
```csharp
var order = new Order();
order.ChangeStatus(OrderStatus.Paid);
order.ChangeStatus(OrderStatus.Shipped);
Console.WriteLine($"status={order.Status}");

try { order.ChangeStatus(OrderStatus.Cancelled); }
catch (OrderStateException ex) { Console.WriteLine($"error={ex.Message}"); }

public enum OrderStatus { New, Paid, Shipped, Cancelled }
public sealed class OrderStateException(string message) : InvalidOperationException(message);

public sealed class Order
{
    public OrderStatus Status { get; private set; } = OrderStatus.New;

    public void ChangeStatus(OrderStatus target)
    {
        // Таблица переходов в виде шаблонов.
        bool allowed = (Status, target) switch
        {
            (OrderStatus.New, OrderStatus.Paid or OrderStatus.Cancelled) => true,
            (OrderStatus.Paid, OrderStatus.Shipped or OrderStatus.Cancelled) => true,
            _ => false,
        };

        if (!allowed) throw new OrderStateException($"Переход {Status} -> {target} запрещён.");
        Status = target;
    }
}
```

```text
status=Shipped
error=Переход Shipped -> Cancelled запрещён.
```

### Проверка параметров

Проверка возвращает список ошибок, а не бросает исключение.

<!-- runnable -->
```csharp
var validator = new OrderValidator();
var validOrder = new NewOrder("ord-1", 1500m, 2);
var brokenOrder = new NewOrder("", 0m, 0);

Console.WriteLine($"valid_errors={validator.Validate(validOrder).Count}");
foreach (ValidationError error in validator.Validate(brokenOrder))
    Console.WriteLine($"error={error.Field}: {error.Message}");

public sealed record NewOrder(string Id, decimal Amount, int ItemCount);
public sealed record ValidationError(string Field, string Message);

public sealed class OrderValidator
{
    public IReadOnlyList<ValidationError> Validate(NewOrder order)
    {
        var errors = new List<ValidationError>();
        if (string.IsNullOrWhiteSpace(order.Id))
            errors.Add(new ValidationError("id", "Идентификатор обязателен."));
        if (order.Amount <= 0)
            errors.Add(new ValidationError("amount", "Сумма должна быть больше нуля."));
        if (order.ItemCount is < 1 or > 100)
            errors.Add(new ValidationError("items", "Число позиций от 1 до 100."));
        return errors;
    }
}
```

```text
valid_errors=0
error=id: Идентификатор обязателен.
error=amount: Сумма должна быть больше нуля.
error=items: Число позиций от 1 до 100.
```

### Контракт библиотеки

Интерфейс репозитория отделяет домен от хранения. Неуспешный поиск имеет
свой тип `OrderNotFoundException`.

```csharp
public sealed record Order(Guid Id, decimal Amount, OrderStatus Status);

public interface IOrderRepository
{
    Task<Order?> FindAsync(Guid id, CancellationToken ct);
    Task<IReadOnlyList<Order>> ListAsync(OrderStatus? status, int skip, int take, CancellationToken ct);
    Task AddAsync(Order order, CancellationToken ct);
}

public interface IOrderService
{
    Task<Order> CreateAsync(decimal amount, CancellationToken ct);
    Task<Order> GetAsync(Guid id, CancellationToken ct);
    Task<Order> ChangeStatusAsync(Guid id, OrderStatus target, CancellationToken ct);
}
```

API превращает исключения в коды ответа. Исключения разбирает
[глава 9](../part-4-reliability/09-exceptions-dispose.md), а контракт и пакет
[глава 13](../part-6-ecosystem/13-assemblies-nuget.md).

## Под капотом

EF Core переводит LINQ-запрос в SQL провайдера. Кэш запросов хранит план,
а миграции пишут имя в таблицу `__EFMigrationsHistory`.

## Сравнение с Go и C++

| Задача | Go | .NET в проекте |
|---|---|---|
| Структура решения | `go.mod` и пакеты | `.sln` и проекты |
| Доступ к базе | `database/sql`, `sqlc` | EF Core и миграции |
| HTTP | `net/http` | Minimal API |
| Ошибки домена | значения `error` | типы исключений |

Границу модуля в Go задаёт `go.mod`, а в .NET проект.

## Ошибки новичков

1. Схема не обновляется.
   Причина: применён `EnsureCreated`.
   Исправление: применяйте миграции.
2. Библиотеку нельзя протестировать без базы.
   Причина: типы EF Core попали в модель домена.
   Исправление: храните отдельную сущность и маппинг.
3. Ошибка параллельного доступа.
   Причина: `DbContext` живёт в синглтоне.
   Исправление: время жизни `Scoped` и новый контекст на запрос.

## Практика

Работайте по шагам в пустом каталоге вне репозитория курса.

### Задание 1. Решение и библиотека

**Цель:** создать структуру из трёх проектов и контракт библиотеки.

**Условие:** создайте `Orders.sln` и проекты `Course.Orders`,
`Course.Orders.Api` и `Course.Orders.Tests`. Добавьте ссылки
и перенесите в библиотеку модель, интерфейсы и исключения.

**Критерии приёмки:**

- `dotnet build Orders.sln` завершается с кодом 0;
- библиотека не ссылается на ASP.NET Core и EF Core;
- в библиотеке есть тип `OrderNotFoundException`.

<details>
<summary>Решение</summary>

```bash
dotnet new sln -n Orders
dotnet new classlib -n Course.Orders -o src/Course.Orders
dotnet new web -n Course.Orders.Api -o src/Course.Orders.Api
dotnet new xunit -n Course.Orders.Tests -o tests/Course.Orders.Tests
dotnet sln add src/Course.Orders src/Course.Orders.Api tests/Course.Orders.Tests
dotnet add src/Course.Orders.Api reference src/Course.Orders
dotnet add tests/Course.Orders.Tests reference src/Course.Orders src/Course.Orders.Api
dotnet build Orders.sln
```

</details>

### Задание 2. SQLite и миграции

**Цель:** подключить хранение через EF Core и создать схему миграцией.

**Условие:** добавьте пакеты `Microsoft.EntityFrameworkCore.Sqlite` и
`Microsoft.EntityFrameworkCore.Design`. Зарегистрируйте `OrdersDbContext`
со временем жизни `Scoped` и строкой `Data Source=orders.db`.

**Критерии приёмки:**

- `dotnet ef database update` создаёт `orders.db`;
- таблица `Orders` содержит столбцы `Id`, `Amount`, `Status`;
- таблица `__EFMigrationsHistory` содержит `InitialCreate`.

<details>
<summary>Решение</summary>

```bash
dotnet tool install --global dotnet-ef
dotnet ef migrations add InitialCreate --project src/Course.Orders.Api
dotnet ef database update --project src/Course.Orders.Api
```

EF Core разбирает [глава 16](../part-7-aspnet/16-aspnet-core-data-production.md).

</details>

### Задание 3. Создание, чтение и список

**Цель:** реализовать три endpoint и ответ с ошибкой `ProblemDetails`.

**Условие:** `POST /orders` принимает `{ "amount": 1500 }`. Два `GET` отдают
заказ и список, неверный параметр даёт 400.

**Критерии приёмки:**

- `POST` с корректным телом возвращает 201 и заголовок `Location`;
- `POST` с `amount` равным 0 даёт 400 и поле `errors`.

<details>
<summary>Решение</summary>

```csharp
app.MapPost("/orders", async (CreateOrderRequest request, IOrderService service, CancellationToken ct) =>
{
    if (request.Amount <= 0)
        return Results.ValidationProblem(new Dictionary<string, string[]>
        {
            ["amount"] = ["Сумма должна быть больше нуля."],
        });

    Order order = await service.CreateAsync(request.Amount, ct);
    return Results.Created($"/orders/{order.Id}", order);
});

app.MapGet("/orders/{id:guid}", async (Guid id, IOrderService service, CancellationToken ct) =>
{
    Order? order = await service.GetAsync(id, ct);
    return order is null ? Results.NotFound() : Results.Ok(order);
});

app.MapGet("/orders", async (OrderStatus? status, int skip, int take, IOrderService service, CancellationToken ct) =>
    Results.Ok(await service.ListAsync(status, skip, Math.Clamp(take, 1, 100), ct)));
```

```bash
curl -s -i -X POST http://localhost:5000/orders -H 'Content-Type: application/json' -d '{"amount":1500}'
```

```text
HTTP/1.1 201 Created
Location: /orders/3f2c1a9e-6f4b-4c1d-9a7e-2b8d5c0f1e34
```

```bash
curl -s http://localhost:5000/orders/3f2c1a9e-6f4b-4c1d-9a7e-2b8d5c0f1e34
```

```text
{"id":"3f2c1a9e-6f4b-4c1d-9a7e-2b8d5c0f1e34","amount":1500,"status":0}
```

```bash
curl -s 'http://localhost:5000/orders?status=Paid&skip=0&take=20'
```

```text
[{"id":"3f2c1a9e-6f4b-4c1d-9a7e-2b8d5c0f1e34","amount":1500,"status":1}]
```

Список строят с `AsNoTracking` и `Math.Clamp`. См. [глава 15](../part-7-aspnet/15-aspnet-core-basics.md).

</details>

### Задание 4. Смена статуса

**Цель:** применить автомат статусов и вернуть правильный код.

**Условие:** `POST /orders/{id}/status` принимает `{ "status": "Paid" }`.
Допустимый переход даёт 200, запрещённый даёт 409, чужой заказ даёт 404.

**Критерии приёмки:**

- переход `New` в `Paid` возвращает 200 и `"status": 1`;
- повторный переход `Paid` в `Paid` возвращает 409;
- неизвестное имя статуса возвращает 400.

<details>
<summary>Решение</summary>

```csharp
Order order = await _repository.FindAsync(id, ct) ?? throw new OrderNotFoundException(id);
order.ChangeStatus(target);
await _repository.UpdateAsync(order, ct);
return order;
```

```bash
curl -s -i -X POST http://localhost:5000/orders/3f2c1a9e-6f4b-4c1d-9a7e-2b8d5c0f1e34/status -H 'Content-Type: application/json' -d '{"status":"Paid"}'
```

```text
HTTP/1.1 200 OK
{"id":"3f2c1a9e-6f4b-4c1d-9a7e-2b8d5c0f1e34","amount":1500,"status":1}
```

</details>
### Задание 5. Модульные тесты

**Цель:** проверить бизнес-правила без базы и без HTTP.

**Условие:** напишите три теста на `OrderService` с подделкой
`IOrderRepository`: создание, отказ при нулевой сумме и запрещённый переход.

**Критерии приёмки:**

- `dotnet test` проходит;
- тест на нулевую сумму ожидает `ArgumentException`;
- тест на запрещённый переход ожидает `OrderStateException`.

<details>
<summary>Решение</summary>

```csharp
[Fact]
public async Task ChangeStatusAsync_RejectsTransitionFromShipped()
{
    // Подготовка: заказ уже отгружен.
    var repository = new FakeOrderRepository();
    Order shipped = await SeedShippedOrder(repository);
    var service = new OrderService(repository);

    // Действие и проверка: отмена после отгрузки запрещена.
    OrderStateException error = await Assert.ThrowsAsync<OrderStateException>(
        () => service.ChangeStatusAsync(shipped.Id, OrderStatus.Cancelled, CancellationToken.None));
    Assert.Equal(OrderStatus.Shipped, error.Current);
}
```

Шаблон тестов разбирает [глава 14](../part-6-ecosystem/14-testing.md).

</details>

### Задание 6. Интеграционные тесты

**Цель:** проверить endpoint через настоящий конвейер ASP.NET Core.

**Условие:** подключите `Microsoft.AspNetCore.Mvc.Testing`. Создайте
`WebApplicationFactory<Program>` с базой SQLite во временном файле.

**Критерии приёмки:**

- `dotnet test` проходит все тесты;
- тест создания читает заголовок `Location`;
- тест ошибки проверяет тип `application/problem+json`.

<details>
<summary>Решение</summary>

```csharp
public sealed class OrdersApiFactory : WebApplicationFactory<Program>
{
    protected override void ConfigureWebHost(IWebHostBuilder builder) =>
        builder.ConfigureServices(services =>
        {
            services.RemoveAll<DbContextOptions<OrdersDbContext>>();
            services.AddDbContext<OrdersDbContext>(options =>
                options.UseSqlite($"Data Source={Path.GetTempFileName()}"));
        });
}

[Fact]
public async Task PostOrder_ReturnsCreated()
{
    // Подготовка: клиент поверх настоящего конвейера.
    await using var factory = new OrdersApiFactory();
    HttpClient client = factory.CreateClient();

    // Действие и проверка: создание заказа.
    HttpResponseMessage response = await client.PostAsJsonAsync("/orders", new { amount = 1500 });
    Assert.Equal(HttpStatusCode.Created, response.StatusCode);
}
```

</details>

### Задание 7. Метрика, трасса, структурированный лог

**Цель:** добавить наблюдаемость в реальный запрос.

**Условие:** создайте `Meter("Course.Orders")` со счётчиком
`orders.created` и `ActivitySource("Course.Orders")` с областью лога.

**Критерии приёмки:**

- `dotnet-counters` показывает `orders.created`;
- лог создания содержит поле `OrderId`;
- метка счётчика не содержит идентификатор заказа.

<details>
<summary>Решение</summary>

```csharp
public static class Telemetry
{
    public static readonly Meter Meter = new("Course.Orders", "1.0.0");
    public static readonly Counter<long> OrdersCreated = Meter.CreateCounter<long>("orders.created");
    public static readonly ActivitySource Source = new("Course.Orders");

    public static void RecordCreated(ILogger logger, Order order)
    {
        using Activity? activity = Source.StartActivity("create-order");
        using IDisposable scope = logger.BeginScope(new Dictionary<string, object> { ["OrderId"] = order.Id });
        OrdersCreated.Add(1, new KeyValuePair<string, object?>("status", "new"));
        logger.LogInformation("Заказ создан, сумма {Amount}", order.Amount);
    }
}
```

Устройство сигналов разбирает [глава 17](17-diagnostics.md).

</details>
### Задание 8. Пакет в локальном источнике

**Цель:** опубликовать библиотеку как пакет и подключить в другом проекте.

**Условие:** задайте `PackageId` и `Version`. Соберите пакет и добавьте
каталог `feed` как источник NuGet.

**Критерии приёмки:**

- `dotnet pack` создаёт файл `Course.Orders.1.0.0.nupkg`;
- `dotnet nuget list source` показывает источник `local`;
- консольный проект собирается с `PackageReference` на `Course.Orders`.

<details>
<summary>Решение</summary>

```bash
dotnet pack src/Course.Orders -c Release -o ./feed
dotnet nuget add source ./feed --name local
dotnet new console -n Orders.Consumer -o src/Orders.Consumer
dotnet add src/Orders.Consumer package Course.Orders --version 1.0.0 --source ./feed
```

Подготовку пакета разбирает
[глава 13](../part-6-ecosystem/13-assemblies-nuget.md).

</details>

## Вопросы для самопроверки

1. Почему библиотека не должна ссылаться на EF Core и ASP.NET Core?
2. Зачем модель EF Core отделяют от модели домена?
3. Чем 404 отличается от 409 при смене статуса заказа?
4. Почему `DbContext` регистрируют со временем жизни `Scoped`?
5. Что проверяет интеграционный тест, чего не проверяет модульный?

## Что дальше

- [Приложение C. Источники и план развития](../appendix/c-resources.md)
  перечисляет книги и темы для роста.

## Источники

- [ASP.NET Core Minimal APIs](https://learn.microsoft.com/en-us/aspnet/core/fundamentals/minimal-apis/): маршруты, привязка параметров и `Results`.
- [Handle errors in ASP.NET Core](https://learn.microsoft.com/en-us/aspnet/core/fundamentals/error-handling/): `ProblemDetails` и `IExceptionHandler`.
