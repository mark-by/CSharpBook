# Глава 16. ASP.NET Core: данные и эксплуатация

> **Что вы изучите:** EF Core и миграции. Затем отказоустойчивые HTTP-вызовы
> и проверку подлинности. Отдельно фоновые задачи и публикацию.
>
> **Уровень:** 🟡 продвинутый
>
> **Время:** примерно 110 минут

## Зачем это нужно

Go-разработчик пишет SQL вручную и передаёт его в `database/sql`. Миграции
запускает отдельная программа вроде `golang-migrate`. Схему базы он держит
в голове и в файлах миграций.

EF Core заменяет ручной SQL построителем запросов. Разработчик пишет LINQ,
провайдер создаёт SQL. Такая схема ускоряет работу, но скрывает число запросов.
Отсюда N+1, лишние колонки и медленные страницы.

Вторая половина главы — эксплуатация. Сервис вызывает чужие API, работает
в фоне, проверяет состояние и разворачивается в контейнере. Каждая тема
показывает, что настраивает код, а что среда.

## Теория

### 16.1 Модель, контекст, строка подключения

`DbContext` — сессия работы с базой. `DbSet<T>` — набор сущностей одного типа.
Провайдер переводит LINQ в SQL конкретной базы.

```xml
<ItemGroup>
  <PackageReference Include="Microsoft.EntityFrameworkCore.Sqlite" Version="10.0.0" />
  <PackageReference Include="Microsoft.EntityFrameworkCore.Design" Version="10.0.0" PrivateAssets="all" />
</ItemGroup>
```

Пакет `Design` нужен только инструментам `dotnet ef`, поэтому его помечают
`PrivateAssets="all"`.

```csharp
public sealed class AppDbContext(DbContextOptions<AppDbContext> options) : DbContext(options)
{
    public DbSet<Order> Orders => Set<Order>();
    public DbSet<Customer> Customers => Set<Customer>();
}
```

Контекст регистрируют в контейнере. Строку подключения берут из конфигурации.

```csharp
builder.Services.AddDbContext<AppDbContext>(options =>
    options.UseSqlite(builder.Configuration.GetConnectionString("Orders")));
```

Ключ строки подключения задают в `appsettings.json`:

```json
{
  "ConnectionStrings": { "Orders": "Data Source=orders.db" }
}
```

Схему создают миграции. Каждая миграция — файл с кодом `Up` и `Down`.
Инструмент `dotnet ef` создаёт файл по текущей модели.

```bash
dotnet tool install --global dotnet-ef
dotnet ef migrations add InitialCreate
dotnet ef database update
```

Миграции применяют до запуска приложения или отдельной командой. Приложение
не меняет схему само. Это отличие от `golang-migrate` только в инструменте:
и там и здесь миграция — отдельный шаг развёртывания.

### 16.2 Отслеживание изменений и запросы

Контекст отслеживает загруженные сущности. `SaveChanges` сравнивает текущие
значения с исходными и создаёт `INSERT`, `UPDATE` или `DELETE`. Отслеживание
стоит памяти и времени, поэтому запрос только на чтение помечают
`AsNoTracking()`.

Данные связи загружают явно через `Include`. Ленивую загрузку EF Core
не включает: без `Include` навигационное свойство пустое.

N+1 возникает, когда код обходит список и делает запрос на каждый элемент.
Пример ниже считает обращения к поддельной базе. Проекция заменяет цикл одним
запросом с готовыми строками.

<!-- runnable -->
```csharp
// Поддельная база: каждое обращение увеличивает счётчик.
static class Program
{
    private static int _calls;
    private static readonly (int Id, int CustomerId)[] Orders = [(1, 1), (2, 2), (3, 1)];
    private static readonly Dictionary<int, string> Customers = new() { [1] = "Анна", [2] = "Борис" };

    private static IReadOnlyList<(int Id, int CustomerId)> LoadOrders()
    {
        _calls++;
        return Orders;
    }

    private static string LoadCustomer(int id)
    {
        _calls++;
        return Customers[id];
    }

    // Проекция: один запрос возвращает готовые строки.
    private static IReadOnlyList<string> LoadRows()
    {
        _calls++;
        return Orders.Select(order => $"{order.Id}: {Customers[order.CustomerId]}").ToList();
    }

    private static void Main()
    {
        // N+1: отдельный запрос покупателя на каждый заказ.
        _calls = 0;
        var naive = new List<string>();
        foreach (var order in LoadOrders()) naive.Add($"{order.Id}: {LoadCustomer(order.CustomerId)}");
        var naiveCalls = _calls;

        _calls = 0;
        var rows = LoadRows();

        Console.WriteLine($"N+1: обращений {naiveCalls}, строк {naive.Count}");
        Console.WriteLine($"проекция: обращений {_calls}, строк {rows.Count}");
    }
}
```

```text
N+1: обращений 4, строк 3
проекция: обращений 1, строк 3
```

В EF Core проекция выглядит так. Провайдер создаёт один `SELECT` с `JOIN`
и читает только нужные колонки.

```csharp
var rows = await context.Orders
    .AsNoTracking()
    .Select(order => new OrderRow(order.Id, order.Customer.Name))
    .ToListAsync(token);
```

Массовые изменения выполняют без загрузки сущностей. `ExecuteUpdate`
и `ExecuteDelete` отправляют один SQL и не создают транзакцию сами.

```csharp
await context.Orders
    .Where(order => order.Status == "open")
    .ExecuteUpdateAsync(set => set.SetProperty(order => order.Status, "closed"), token);

await context.Orders.Where(order => order.IsDraft).ExecuteDeleteAsync(token);
```

Несколько операций объединяют транзакцией. Без неё каждую операцию фиксируют
отдельно.

```csharp
await using var transaction = await context.Database.BeginTransactionAsync(token);
context.Orders.Add(new Order { Number = "1001" });
await context.SaveChangesAsync(token);
await transaction.CommitAsync(token);
```

### 16.3 Отказоустойчивые HTTP-вызовы

`HttpClient` нельзя создавать на каждый запрос: сокеты не освобождают.
Фабрика переиспользует обработчики и обновляет DNS. Клиент получают через
`IHttpClientFactory` или типизированный клиент.

```csharp
public sealed class CatalogClient(HttpClient client)
{
    public Task<CatalogItem?> FindAsync(int id, CancellationToken token) =>
        client.GetFromJsonAsync<CatalogItem>($"/items/{id}", token);
}

builder.Services.AddHttpClient<CatalogClient>(client =>
{
    client.BaseAddress = new Uri("https://catalog.internal");
    client.Timeout = TimeSpan.FromSeconds(5);
});
```

Таймаут ограничивает один вызов. Повторы и предохранитель добавляет пакет
`Microsoft.Extensions.Http.Resilience`. Стандартный обработчик включает
ограничитель, общий таймаут, повтор, предохранитель и таймаут попытки.

```csharp
builder.Services.AddHttpClient<CatalogClient>(client =>
{
    client.BaseAddress = new Uri("https://catalog.internal");
}).AddStandardResilienceHandler(options =>
{
    options.Retry.MaxRetryAttempts = 3;
    options.Retry.Delay = TimeSpan.FromMilliseconds(200);
    options.Retry.BackoffType = Polly.DelayBackoffType.Exponential;
});
```

Повтор допустим только для идемпотентных операций. Повторная отправка платежа
списывает деньги дважды. Для таких вызовов повтор отключают или вводят ключ
идемпотентности.

Пример ниже показывает механику повтора: пауза растёт с каждой попыткой.
Задержку передают делегатом, поэтому пример не ждёт реального времени.

<!-- runnable -->
```csharp
static class Program
{
    // Поддельная пауза: записывает интервал, но не ждёт.
    private static Task Pause(List<TimeSpan> log, TimeSpan value)
    {
        log.Add(value);
        return Task.CompletedTask;
    }

    // Вызов падает два раза и затем завершается успешно.
    private static async Task<string> CallAsync(int[] attempts)
    {
        attempts[0]++;
        await Task.Yield();
        if (attempts[0] < 3) throw new IOException($"сбой {attempts[0]}");
        return "успех";
    }

    private static async Task Main()
    {
        var pauses = new List<TimeSpan>();
        var attempts = new int[1];
        var delay = TimeSpan.FromMilliseconds(100);

        for (var attempt = 1; attempt <= 3; attempt++)
        {
            try
            {
                Console.WriteLine($"попытка {attempt}: {await CallAsync(attempts)}");
                break;
            }
            catch (IOException error)
            {
                Console.WriteLine($"попытка {attempt}: {error.Message}");
                await Pause(pauses, delay);
                delay *= 2;
            }
        }
        Console.WriteLine($"паузы: {string.Join(", ", pauses.Select(v => $"{v.TotalMilliseconds} мс"))}");
    }
}
```

```text
попытка 1: сбой 1
попытка 2: сбой 2
попытка 3: успех
паузы: 100 мс, 200 мс
```

### 16.4 Проверка подлинности и авторизация

Проверка подлинности отвечает на вопрос «кто это». Авторизация отвечает
на вопрос «что ему можно». Первую задачу решает схема проверки, вторую —
политика.

| Схема | Где хранят состояние | Типичный клиент |
|---|---|---|
| cookie | защищённый cookie в браузере | веб-приложение |
| JWT | токен в заголовке `Authorization` | мобильное приложение, сервис |

Схему JWT подключают через `AddJwtBearer`. Ключ и параметры берут
из конфигурации.

```csharp
builder.Services.AddAuthentication(JwtBearerDefaults.AuthenticationScheme)
    .AddJwtBearer(options =>
    {
        options.TokenValidationParameters = new TokenValidationParameters
        {
            ValidateIssuer = true,
            ValidateAudience = true,
            ValidateLifetime = true,
            ValidIssuer = builder.Configuration["Jwt:Issuer"],
            ValidAudience = builder.Configuration["Jwt:Audience"],
            IssuerSigningKey = new SymmetricSecurityKey(
                Encoding.UTF8.GetBytes(builder.Configuration["Jwt:Key"]!)),
        };
    });
```

Политика описывает требование к пользователю. Атрибут `[Authorize]` применяет
политику к контроллеру или методу.

```csharp
builder.Services.AddAuthorization(options =>
{
    options.AddPolicy("Manager", policy => policy.RequireClaim("role", "manager"));
});

[Authorize(Policy = "Manager")]
[HttpGet("report")]
public IActionResult Report() => Ok(User.FindFirstValue(ClaimTypes.NameIdentifier));
```

Компоненты `UseAuthentication` и `UseAuthorization` ставят после `UseRouting`.
`HttpContext.User` типа `ClaimsPrincipal` заполняет первый компонент, политику
проверяет второй.

Секреты не хранят в `appsettings.json`. Локально их держат в хранилище секретов
пользователя, в промышленной среде — в переменных окружения или в хранилище
секретов платформы.

```bash
dotnet user-secrets init
dotnet user-secrets set "Jwt:Key" "dev-only-key-value"
```

### 16.5 Фоновые задачи

`BackgroundService` — базовый класс для долгой работы. Метод `ExecuteAsync`
получает `CancellationToken`, и host отменяет его при остановке.

```csharp
public sealed class OutboxWorker(Channel<OutboxItem> channel) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        await foreach (var item in channel.Reader.ReadAllAsync(stoppingToken))
            await SendAsync(item, stoppingToken);
    }
}
```

`Channel<T>` — очередь между производителем и обработчиком. Очередь
с пределом создаёт давление на производителя вместо роста памяти. Для
периодической работы применяют `PeriodicTimer`: он не накапливает пропуски,
как `Task.Delay` в цикле.

| Средство | Когда применяют |
|---|---|
| `IHostedService` | нужен свой порядок запуска и остановки |
| `BackgroundService` | долгий цикл с отменой через `CancellationToken` |
| `PeriodicTimer` | работа через равные интервалы |
| `Channel<T>` | передача работы от запроса к обработчику |

Пример ниже повторяет схему обработчика без host. Писатель завершает очередь,
и читатель выходит из цикла.

<!-- runnable -->
```csharp
using System.Threading.Channels;

static class Program
{
    private static async Task Main()
    {
        // Очередь между производителем и обработчиком.
        var channel = Channel.CreateBounded<int>(capacity: 4);

        // Обработчик читает очередь до её завершения писателем.
        var worker = Task.Run(async () =>
        {
            await foreach (var item in channel.Reader.ReadAllAsync())
                Console.WriteLine($"обработано: {item}");
        });

        foreach (var id in new[] { 10, 20, 30 }) await channel.Writer.WriteAsync(id);
        channel.Writer.Complete();
        await worker;
    }
}
```

```text
обработано: 10
обработано: 20
обработано: 30
```

Фоновый сервис живёт как singleton. `DbContext` он получает через
`IServiceScopeFactory`, по области на единицу работы.

### 16.6 Проверки состояния

Проверка состояния сообщает платформе, готов ли экземпляр принимать трафик.
Пакет `Microsoft.Extensions.Diagnostics.HealthChecks.EntityFrameworkCore`
добавляет проверку базы.

```csharp
builder.Services.AddHealthChecks()
    .AddDbContextCheck<AppDbContext>("db", tags: ["ready"]);

app.MapHealthChecks("/health/ready", new HealthCheckOptions
{
    Predicate = check => check.Tags.Contains("ready"),
});
```

Проверка живости не читает базу. Иначе недоступная база перезапустит
здоровые экземпляры.

### 16.7 Публикация

Публикация собирает файлы приложения в каталог или образ контейнера.

```bash
dotnet publish -c Release -o out
docker build -t orders-api .
docker run --rm -p 8080:8080 -e ASPNETCORE_ENVIRONMENT=Production \
  -e ConnectionStrings__Orders="Data Source=/data/orders.db" orders-api
```

Двойное подчёркивание `__` разделяет уровни ключа конфигурации. Переменная
`ConnectionStrings__Orders` перекрывает значение из файла.

```dockerfile
FROM mcr.microsoft.com/dotnet/aspnet:10.0
WORKDIR /app
COPY out .
ENV ASPNETCORE_HTTP_PORTS=8080
ENTRYPOINT ["dotnet", "Orders.Api.dll"]
```

Файлы `appsettings.json` и `appsettings.Production.json` копируют в образ.
Секреты в образ не кладут.

## Под капотом

### Как EF Core строит SQL

Цепочка `IQueryable<T>` хранит дерево выражений. Провайдер переводит дерево
в SQL и кэширует результат перевода. Ключ кэша — форма выражения, а не значения
параметров.

```mermaid
flowchart LR
    A["LINQ-запрос"] --> B["Дерево выражений"]
    B --> C["Кэш запросов<br/>по форме дерева"]
    C -->|промах| D["Перевод в SQL"]
    C -->|попадание| E["SQL с параметрами"]
    D --> E
    E --> F["Выполнение в базе"]
    F --> G["Материализация объектов"]
```

Значения передают параметрами, поэтому одинаковые запросы с разными `id`
используют один план. Разные формы запроса дают разные записи кэша.

### Контекст, соединения, перехватчики

`AddDbContext` регистрирует контекст как scoped. Область запроса создаёт новый
контекст и освобождает его после ответа. Провайдер держит пул соединений,
поэтому открытие соединения не создаёт новый сокет.

Перехватчик (`IInterceptor`) подключают к конвейеру контекста. Через него
пишут журнал SQL, добавляют метку времени или проверяют права.

```csharp
options.AddInterceptors(new SqlLoggingInterceptor(loggerFactory));
```

## Сравнение с Go и C++

| Задача | Go | EF Core |
|---|---|---|
| запрос | `database/sql` и текст SQL | LINQ и построитель запросов |
| строка результата | `Scan` в структуру | материализация сущности |
| миграции | `golang-migrate` и файлы SQL | `dotnet ef` и файлы миграций |
| транзакция | `Begin`, `Commit`, `Rollback` | `BeginTransactionAsync` |
| пул соединений | внутри `database/sql` | внутри провайдера EF Core |
| повтор HTTP-вызова | цикл или `go-retryablehttp` | обработчик `HttpClient` |

В Go число запросов видно в коде: каждый `Query` — отдельный вызов. В EF Core
запрос возникает неявно, поэтому его проверяют журналом SQL. В C++ ORM редки,
и работу с базой пишут вручную.

## Ошибки новичков

1. Контекст живёт в singleton.
   Причина: кэш отслеживания растёт, а состояние переходит между запросами.
   Исправление: оставьте `AddDbContext` без изменения времени жизни.
2. Код обходит список и читает навигационное свойство.
   Причина: каждый элемент даёт отдельный запрос, это N+1.
   Исправление: примените `Include` или проекцию в DTO.
3. Запрос на чтение работает с отслеживанием.
   Причина: контекст хранит копии сущностей и тратит память.
   Исправление: добавьте `AsNoTracking()`.
4. Повтор работает для `POST` без ключа идемпотентности.
   Причина: повторная отправка создаёт второй заказ.
   Исправление: отключите повтор или добавьте ключ идемпотентности.
5. Код вызывает `ExecuteUpdate` без транзакции вместе с `SaveChanges`.
   Причина: каждую операцию фиксируют отдельно, и часть данных теряется.
   Исправление: оберните операции в `BeginTransactionAsync`.

## Практика

### Задание 1. Посчитать обращения

**Цель:** увидеть N+1 в числах и убрать его проекцией.

**Условие:** загрузите три заказа и имя покупателя для каждого. Сначала
циклом с отдельным запросом покупателя, затем одной проекцией. Выведите число
обращений к базе.

**Критерии приёмки:**

- цикл даёт `4` обращения;
- проекция даёт `1` обращение;
- обе версии возвращают три строки;
- код возврата программы равен `0`.

**Подсказка:** считайте обращения статическим счётчиком в методах загрузки.

<details>
<summary>Решение</summary>

```csharp
// Проекция: один вызов базы и готовые строки.
private static IReadOnlyList<string> LoadRows()
{
    _calls++;
    return Orders.Select(order => $"{order.Id}: {Customers[order.CustomerId]}").ToList();
}
```

Цикл увеличивает `_calls` один раз на заказ и один раз на покупателя,
проекция — один раз. Счётчик выдаёт четыре обращения против одного.

</details>

### Задание 2. Первая миграция

**Цель:** создать схему SQLite и применить миграцию.

**Условие:** создайте проект. Подключите пакет
`Microsoft.EntityFrameworkCore.Sqlite`. Опишите сущность `Order` с полями
`Id` и `Number`. Создайте миграцию `InitialCreate`. Примените миграцию
командой `dotnet ef database update`.

**Критерии приёмки:**

- каталог `Migrations` содержит файл `*_InitialCreate.cs`;
- файл базы `orders.db` существует после `dotnet ef database update`;
- команда `dotnet ef migrations list` показывает миграцию `InitialCreate`.

**Подсказка:** строка подключения должна совпадать у приложения и у `dotnet ef`.

<details>
<summary>Решение</summary>

```bash
dotnet new web -n Orders.Api
cd Orders.Api
dotnet add package Microsoft.EntityFrameworkCore.Sqlite
dotnet add package Microsoft.EntityFrameworkCore.Design
dotnet tool install --global dotnet-ef
dotnet ef migrations add InitialCreate
dotnet ef database update
```

Контекст получает строку `Data Source=orders.db` из `appsettings.json`.
Команда `dotnet ef` создаёт файл базы в каталоге проекта.

</details>

### Задание 3. Фоновая задача с очередью

**Цель:** собрать обработчик очереди с корректной остановкой.

**Условие:** зарегистрируйте `Channel<Guid>` как singleton и `BackgroundService`,
который читает очередь. Запустите приложение. Остановите его через `Ctrl+C`.
Проверьте, что обработчик завершился без исключения.

**Критерии приёмки:**

- при остановке host в журнале нет `OperationCanceledException`;
- обработчик печатает каждый элемент очереди;
- регистрация очереди использует `Channel.CreateBounded(100)`.

**Подсказка:** передайте `stoppingToken` в `ReadAllAsync`.

<details>
<summary>Решение</summary>

```csharp
builder.Services.AddSingleton(Channel.CreateBounded<Guid>(100));
builder.Services.AddHostedService<OutboxWorker>();

public sealed class OutboxWorker(Channel<Guid> channel, ILogger<OutboxWorker> logger)
    : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        try
        {
            await foreach (var id in channel.Reader.ReadAllAsync(stoppingToken))
                logger.LogInformation("Отправка {Id}", id);
        }
        catch (OperationCanceledException)
        {
            // Штатная остановка host.
        }
    }
}
```

Перехват отмены делает остановку штатной. Без него host записывает ошибку.

</details>

### Задание 4. Проверка готовности

**Цель:** разделить проверку живости и готовности.

**Условие:** добавьте проверку базы с тегом `ready`. Подключите `/health/live`
без проверок и `/health/ready` только с тегом `ready`.

**Критерии приёмки:**

- `/health/live` отвечает `200` при доступной и при недоступной базе;
- `/health/ready` отвечает `503`, если файл базы недоступен;
- оба ответа имеют тип `text/plain`.

**Подсказка:** для живости задайте `Predicate = _ => false`.

<details>
<summary>Решение</summary>

```csharp
builder.Services.AddHealthChecks()
    .AddDbContextCheck<AppDbContext>("db", tags: ["ready"]);

app.MapHealthChecks("/health/live", new HealthCheckOptions { Predicate = _ => false });
app.MapHealthChecks("/health/ready", new HealthCheckOptions
{
    Predicate = check => check.Tags.Contains("ready"),
});
```

Проверка живости не зависит от базы. Поэтому недоступная база не запускает
перезапуск здорового экземпляра.

</details>

## Вопросы для самопроверки

1. Почему `DbContext` регистрируют как scoped, а не как singleton?
2. В чём разница по стоимости между `AsNoTracking` и обычным запросом?
3. Как проекция в DTO убирает N+1?
4. Почему `ExecuteUpdate` не входит в транзакцию `SaveChanges`?
5. Где cookie-схема и JWT хранят состояние?
6. Зачем фоновому сервису `IServiceScopeFactory`?
7. Почему проверка живости не читает базу?
8. Почему переменную окружения `ConnectionStrings__Orders` читают как ключ
   конфигурации `ConnectionStrings:Orders`?

## Что дальше

- [Глава 17. Диагностика и наблюдаемость](../part-8-production/17-diagnostics.md) —
  метрики, трассы и поиск утечек.
- [Глава 18. Итоговый проект](../part-8-production/18-capstone.md) — API
  с SQLite, миграциями и тестами.
- [Глава 15. Конвейер обработки запроса](15-aspnet-core-basics.md) — основы,
  которые нужны этой главе.

## Источники

- [EF Core: обзор](https://learn.microsoft.com/ef/core/) — контекст, провайдеры и запросы.
- [EF Core: эффективные запросы](https://learn.microsoft.com/ef/core/performance/efficient-querying) — проекции и N+1.
- [EF Core: массовые операции](https://learn.microsoft.com/ef/core/saving/execute-insert-update-delete) — `ExecuteUpdate` и `ExecuteDelete`.
- [EF Core: миграции](https://learn.microsoft.com/ef/core/managing-schemas/migrations/) — создание и применение.
- [dotnet ef](https://learn.microsoft.com/ef/core/cli/dotnet) — команды инструмента.
- [HttpClientFactory](https://learn.microsoft.com/dotnet/core/extensions/httpclient-factory) — клиенты и обработчики.
- [Проверки состояния](https://learn.microsoft.com/aspnet/core/host-and-deploy/health-checks) — теги и точки проверки.
- [dotnet/efcore](https://github.com/dotnet/efcore) — исходный код EF Core.
