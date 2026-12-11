# Глава 15. ASP.NET Core: host, контейнер зависимостей, конвейер обработки запроса

> **Что вы изучите:** точку входа и контейнер зависимостей. Затем конвейер
> обработки запроса и маршрутизацию. Отдельно minimal API, контроллеры
> и параметры.
>
> **Уровень:** 🔵 средний
>
> **Время:** примерно 100 минут

## Зачем это нужно

В Go связи между частями программы задаёт `main`. ASP.NET Core сам создаёт
объекты, вызывает компоненты конвейера и освобождает ресурсы. Ошибка
в регистрации сервиса проявляется позже, в другом запросе.

## Теория

### 15.1 Точка входа и host

Приложение начинается с `WebApplication.CreateBuilder`. Построитель собирает
конфигурацию, логирование и контейнер зависимостей.

```csharp
var builder = WebApplication.CreateBuilder(args);
builder.Services.AddControllers();
var app = builder.Build();
app.MapGet("/health", () => "ok");
app.Run();
```

`builder.Build()` создаёт `WebApplication` с двумя ролями: `IHost` запускает
приложение, `IApplicationBuilder` собирает конвейер обработки запроса.

| Объект | Роль |
|---|---|
| `builder.Configuration` | источники конфигурации |
| `builder.Services` | регистрации контейнера зависимостей |
| `builder.Logging` | настройка логирования |
| `builder.Environment` | имя окружения и пути приложения |
| `app` | host и построитель конвейера |

Настройки читают из нескольких источников. Поздний источник перекрывает
ранний.

| Порядок | Источник | Когда применяют |
|---|---|---|
| 1 | `appsettings.json` | всегда |
| 2 | `appsettings.{Environment}.json` | файл существует |
| 3 | секреты пользователя | окружение `Development` |
| 4 | переменные окружения | всегда |
| 5 | аргументы командной строки | всегда |

Имя окружения хранит переменная `ASPNETCORE_ENVIRONMENT`. Значения —
`Development`, `Staging`, `Production`. Файл `Properties/launchSettings.json`
задаёт порт для локального запуска. В промышленной среде его не применяют.

### 15.2 Контейнер зависимостей

Контейнер создаёт объекты и передаёт их в конструкторы. Регистрация связывает
тип с реализацией и временем жизни. Методы `AddScoped` и `AddTransient`
отличаются только временем жизни. Циклическая зависимость даёт исключение
при сборке графа.

| Время жизни | Когда создают | Когда освобождают | Пример |
|---|---|---|---|
| singleton | один раз на приложение | при остановке host | кэш, настройки |
| scoped | один раз на область | при завершении области | `DbContext` |
| transient | на каждое разрешение | вместе с владельцем | лёгкий обработчик |

Зачем нужно время жизни `scoped`, показывает пример ниже. Контейнер здесь
простой: словарь регистраций и кэш экземпляров.

<!-- runnable -->
```csharp
enum Lifetime { Singleton, Scoped, Transient }

// Минимальный контейнер: словарь регистраций и кэш экземпляров.
sealed class Container
{
    private readonly Dictionary<Type, (Lifetime Life, Func<Container, object> Create)> _map = [];
    private readonly Dictionary<Type, object> _cache = [];
    private readonly Container _root;

    public Container() => _root = this;

    // Область получает общий словарь регистраций и свой кэш.
    private Container(Container parent) { _map = parent._map; _root = parent._root; }

    public Container CreateScope() => new(this);
    public void Add<T>(Lifetime life, Func<Container, T> create) where T : notnull =>
        _map[typeof(T)] = (life, scope => create(scope));
    public T Get<T>() where T : notnull
    {
        var (life, create) = _map[typeof(T)];
        if (life == Lifetime.Transient) return (T)create(this);
        // Singleton живёт в корне, scoped — в области запроса.
        var owner = life == Lifetime.Singleton ? _root : this;
        if (!owner._cache.TryGetValue(typeof(T), out var value))
            owner._cache[typeof(T)] = value = create(owner);
        return (T)value;
    }
}

static class Counter
{
    private static readonly Dictionary<string, int> Numbers = [];
    public static int Next(string name) => Numbers[name] = Numbers.GetValueOrDefault(name) + 1;
}

sealed class Clock { public int Number { get; } = Counter.Next("clock"); }
sealed class State { public int Number { get; } = Counter.Next("state"); }
sealed class Report { public int Number { get; } = Counter.Next("report"); }

static class Program
{
    private static void Main()
    {
        var root = new Container();
        root.Add(Lifetime.Singleton, _ => new Clock());
        root.Add(Lifetime.Scoped, _ => new State());
        root.Add(Lifetime.Transient, _ => new Report());
        // Два запроса: каждый получает свою область.
        foreach (var request in new[] { 1, 2 })
        {
            var scope = root.CreateScope();
            var report = scope.Get<Report>();
            Console.WriteLine($"запрос {request}: clock={scope.Get<Clock>().Number}, " +
                              $"state={scope.Get<State>().Number}, report={report.Number}");
        }
    }
}
```

```text
запрос 1: clock=1, state=1, report=1
запрос 2: clock=1, state=2, report=2
```

`Clock` живёт всё время работы приложения, `State` — одну область. Отчёт
создают заново для каждого разрешения. Фоновый сервис живёт дольше запроса,
поэтому scoped-сервис внедряют в него через `IServiceScopeFactory`. Иначе
scoped-сервис станет частью singleton и будет жить до остановки host.

Область создаёт `IServiceScopeFactory`, корневой `IServiceProvider` выдаёт
singleton. В окружении `Development` host включает проверку `ValidateScopes`.
Ключевые сервисы выбирают через `AddKeyedSingleton` и `[FromKeyedServices]`.

### 15.3 Конвейер обработки запроса

Конвейер — цепочка делегатов `Func<HttpContext, Func<Task>, Task>`. Компонент
обрабатывает запрос сам, передаёт управление дальше или работает до и после
следующего шага. Конечный шаг имеет тип `RequestDelegate`.

- `Use` добавляет компонент, который вызывает следующий.
- `Run` добавляет последний компонент, следующий шаг не вызывают.
- `Map` добавляет ветку по условию пути.

Порядок регистрации задаёт порядок вызова. Первый компонент становится внешним,
последний отвечает клиенту. Пример ниже повторяет эту схему без фреймворка.

<!-- runnable -->
```csharp
// Контекст запроса: в ASP.NET Core эту роль выполняет HttpContext.
sealed class Context { public required string Path { get; init; } }

static class Program
{
    private static async Task Main()
    {
        // Компонент пишет запись до и после следующего шага.
        Func<Context, Func<Task>, Task> log = async (context, next) =>
        {
            Console.WriteLine($"до: {context.Path}");
            await next();
            Console.WriteLine($"после: {context.Path}");
        };
        // Короткое замыкание: чужой путь дальше не идёт.
        Func<Context, Func<Task>, Task> guard = async (context, next) =>
        {
            if (context.Path.StartsWith("/api")) await next();
            else Console.WriteLine($"отказ: {context.Path}");
        };
        Func<Context, Func<Task>, Task> endpoint = (context, _) =>
        {
            Console.WriteLine($"обработка: {context.Path}");
            return Task.CompletedTask;
        };

        // Сборка с конца: последний компонент становится конечным шагом.
        Func<Context, Task> pipeline = _ => Task.CompletedTask;
        foreach (var current in new[] { log, guard, endpoint }.Reverse())
        {
            var next = pipeline;
            pipeline = context => current(context, () => next(context));
        }
        foreach (var path in new[] { "/api/orders", "/health" })
        {
            Console.WriteLine($"запрос {path}");
            await pipeline(new Context { Path = path });
        }
    }
}
```

```text
запрос /api/orders
до: /api/orders
обработка: /api/orders
после: /api/orders
запрос /health
до: /health
отказ: /health
после: /health
```

`guard` не вызывает следующий шаг для пути `/health`. Ответ формирует сам
компонент. Такое поведение называют коротким замыканием. `WebApplication`
добавляет часть компонентов сам.

```mermaid
flowchart TB
    A["Сервер принимает запрос"] --> B["UseDeveloperExceptionPage<br/>только Development"]
    B --> C["UseRouting<br/>выбор конечной точки"]
    C --> D["UseAuthentication<br/>если включена проверка"]
    D --> E["UseAuthorization<br/>если включена политика"]
    E --> F["Ваши компоненты<br/>после UseRouting"]
    F --> G["UseEndpoints<br/>вызов конечной точки"]
```

`UseRouting` сопоставляет путь с шаблоном и выбирает конечную точку.
`UseEndpoints` вызывает выбранную конечную точку. Компонент между ними видит
`context.GetEndpoint()`, компонент до `UseRouting` конечную точку не видит.

| Свойство `HttpContext` | Содержимое |
|---|---|
| `Request` | метод, путь, заголовки, тело |
| `Response` | код состояния, заголовки, тело |
| `User` | `ClaimsPrincipal` текущего пользователя |
| `RequestServices` | область контейнера для запроса |
| `Items` | словарь для данных компонентов |

`Items` передаёт данные между компонентами: метку старта пишет один компонент,
другой читает её.

### 15.4 Маршрутизация

Шаблон маршрута состоит из сегментов. Литеральный сегмент сравнивают с путём,
сегмент в фигурных скобках захватывает значение.

| Шаблон | Совпадает с | Значения |
|---|---|---|
| `/orders/{id}` | `/orders/42` | `id = "42"` |
| `/orders/{id:int}` | `/orders/abc` | нет совпадения |
| `/files/{*path}` | `/files/a/b.txt` | `path = "a/b.txt"` |
| `/orders/{page?}` | `/orders` и `/orders/2` | `page` может отсутствовать |

Ограничения проверяют формат значения: `int`, `long`, `guid`, `bool`, `alpha`,
`length(2,10)`, `min(1)`. Ограничение отклоняет путь, и маршрутизатор пробует
следующий шаблон.

<!-- runnable -->
```csharp
// Шаблон маршрута: сегменты, ограничение int и обработчик.
sealed class Route(string template, Func<IReadOnlyDictionary<string, string>, string> handler)
{
    private string[] Segments { get; } = template.Trim('/').Split('/');

    public string? TryHandle(string path)
    {
        var parts = path.Trim('/').Split('/');
        if (parts.Length != Segments.Length) return null;
        var values = new Dictionary<string, string>();
        for (var i = 0; i < Segments.Length; i++)
        {
            var segment = Segments[i];
            // Литеральный сегмент совпадает без учёта регистра.
            if (!segment.StartsWith('{'))
            {
                if (!string.Equals(segment, parts[i], StringComparison.OrdinalIgnoreCase)) return null;
                continue;
            }
            var name = segment[1..^1];
            // Ограничение int отклоняет нечисловое значение.
            if (name.EndsWith(":int", StringComparison.Ordinal))
            {
                if (!int.TryParse(parts[i], out _)) return null;
                name = name[..^4];
            }
            values[name] = parts[i];
        }
        return handler(values);
    }
}

static class Program
{
    private static void Main()
    {
        Route[] routes =
        [
            new("/orders/{id:int}", values => $"заказ {values["id"]}"),
            new("/orders/summary", _ => "сводка"),
            new("/users/{name}", values => $"пользователь {values["name"]}"),
        ];
        string[] paths = ["/orders/42", "/orders/summary", "/orders/abc", "/users/anna", "/users/anna/orders"];
        foreach (var path in paths)
        {
            // Маршрутизатор берёт первый шаблон, который прошёл проверку.
            var result = routes.Select(route => route.TryHandle(path)).FirstOrDefault(text => text is not null);
            Console.WriteLine($"{path} -> {result ?? "404"}");
        }
    }
}
```

```text
/orders/42 -> заказ 42
/orders/summary -> сводка
/orders/abc -> 404
/users/anna -> пользователь anna
/users/anna/orders -> 404
```

Путь `/orders/summary` не проходит ограничение `int`, и маршрутизатор берёт
следующий шаблон. Регистрация маршрутов в приложении выглядит так.

```csharp
var orders = app.MapGroup("/api/orders");
orders.MapGet("/{id:int}", (int id) => Results.Ok(new OrderDto(id)));
```

`MapGroup` задаёт общий префикс, фильтры и политики. Контроллеры подключают
через `MapControllers` после `builder.Services.AddControllers()`.

### 15.5 Minimal API: привязка и результаты

Правило выбора источника зависит от типа параметра и атрибута.

| Параметр | Источник |
|---|---|
| строка или число без атрибута | маршрут, затем строка запроса |
| сложный тип без атрибута | тело запроса как JSON |
| `[FromQuery]` | строка запроса |
| `[FromBody]` | тело запроса |
| `[FromServices]` | контейнер зависимостей |
| `HttpContext`, `CancellationToken` | специальные значения |

Результат обработчика — `IResult`, а `TypedResults` возвращает конкретный тип.

```csharp
app.MapGet(
    "/orders/{id:int}",
    Results<Ok<OrderDto>, NotFound> (int id, IOrderService service) =>
        service.Find(id) is { } order ? TypedResults.Ok(order) : TypedResults.NotFound());
```

Фильтр конечной точки реализует `IEndpointFilter`. Фильтр проверяет запрос
до обработчика и может вернуть свой результат. Подключение к группе выглядит
так: `orders.AddEndpointFilter(new ApiKeyFilter(key))`.

### 15.6 Контроллеры

Контроллер — класс с атрибутом `[ApiController]`. Атрибут включает три правила.
Сложный тип читают из тела запроса, неверная модель даёт ответ 400, ошибка
имеет формат `ProblemDetails`.

```csharp
[ApiController]
[Route("api/orders")]
public sealed class OrdersController(IOrderService service) : ControllerBase
{
    [HttpGet("{id:int}")]
    public ActionResult<OrderDto> Get(int id, [FromQuery] bool detailed)
        => service.Find(id) is { } order ? Ok(order) : NotFound();

    [HttpPost]
    public ActionResult<OrderDto> Create([FromBody] CreateOrderRequest request)
        => Ok(service.Create(request));
}
```

`ActionResult<T>` разрешает два вида ответа. Успешный ответ содержит `T`, ошибка
содержит `IActionResult` с кодом состояния. Атрибуты `[Required]`,
`[MaxLength(64)]` и `[Range(1, 1000)]` описывают ограничения модели.

`ProblemDetails` содержит поля `type`, `title`, `status`, `detail` и `instance`.
Расширение добавляет поле `errors` с именами полей, которые не прошли проверку.

### 15.7 Конфигурация и параметры

`IConfiguration` читает значение по ключу через двоеточие:
`builder.Configuration.GetValue<int>("Orders:TimeoutSeconds")`. Шаблон
параметров связывает раздел с классом.

```csharp
public sealed class OrdersOptions
{
    public const string SectionName = "Orders";

    [Required]
    public required string ConnectionString { get; init; }

    [Range(1, 300)]
    public int TimeoutSeconds { get; init; } = 30;
}

builder.Services.AddOptions<OrdersOptions>()
    .Bind(builder.Configuration.GetSection(OrdersOptions.SectionName))
    .ValidateDataAnnotations()
    .ValidateOnStart();
```

| Интерфейс | Время жизни | Обновление | Когда применять |
|---|---|---|---|
| `IOptions<T>` | singleton | при старте | значения не меняются |
| `IOptionsSnapshot<T>` | scoped | на каждый запрос | значения меняются редко |
| `IOptionsMonitor<T>` | singleton | при изменении источника | фоновые сервисы |

`ValidateDataAnnotations` проверяет атрибуты класса параметров.
`ValidateOnStart` запускает проверку при старте, а не при первом чтении.

### 15.8 Логирование

Класс получает `ILogger<T>` через конструктор, и категория лога равна полному
имени типа. Запись `logger.LogInformation("Поиск заказа {OrderId}", id)` передаёт
значение параметром шаблона. Провайдер сохраняет значение отдельно от текста,
и запись становится структурной. Строка интерполяции теряет поля.

| Уровень | Назначение |
|---|---|
| `Trace` | подробная отладка |
| `Debug` | диагностика при разработке |
| `Information` | события работы приложения |
| `Warning` | неожиданное, но допустимое состояние |
| `Error` | отказ операции |
| `Critical` | отказ приложения |

Области `BeginScope` группируют записи одного запроса. Фильтры по категории
и уровню задают в `builder.Logging` или в разделе `Logging:LogLevel`.

## Под капотом

### Host и службы

`WebApplication` построен на `GenericHost`. Host управляет тремя фазами:
сборка контейнера, запуск служб `IHostedService`, остановка в обратном порядке.
Службы `StartAsync` вызывают до приёма запросов, `StopAsync` — после.

### Область на запрос

Сервер создаёт `HttpContext` и передаёт его конвейеру. Фреймворк создаёт
область контейнера до вызова конвейера. Ссылка на область хранится в
`HttpContext.RequestServices`. После ответа область освобождают.

```mermaid
sequenceDiagram
    participant C as Клиент
    participant S as Сервер Kestrel
    participant H as Host
    participant P as Конвейер
    C->>S: HTTP-запрос
    S->>H: создать HttpContext
    H->>H: создать область контейнера
    H->>P: вызвать RequestDelegate
    P-->>H: результат
    H-->>S: ответ
    H->>H: освободить область
```

Освобождение области вызывает `Dispose` у scoped-сервисов, и `DbContext`
закрывает соединение. Поэтому `DbContext` нельзя хранить в singleton.

### DefaultHttpContext и аллокации

`DefaultHttpContext` — стандартная реализация контекста. Объект большой,
поэтому фреймворк переиспользует его через пул, а заголовки и коллекции
создаёт по требованию.

| Источник аллокации | Причина | Как уменьшить |
|---|---|---|
| строка ответа | интерполяция | `WriteAsync` с `ReadOnlyMemory<byte>` |
| чтение тела | буфер по умолчанию | потоковое чтение |
| замыкание компонента | захват переменных | статическая лямбда |

Захват переменной создаёт объект класса замыкания. Компилятор создаёт его
один раз, при сборке конвейера. Провайдер контейнера строит дерево вызовов
(call site) и кэширует его.

## Сравнение с Go и C++

| Задача | Go | ASP.NET Core |
|---|---|---|
| обработчик | `http.HandlerFunc` | `RequestDelegate` |
| выбор по пути | `http.ServeMux`, `chi` | маршрутизация по шаблонам |
| обёртка обработчика | функция вокруг `Handler` | компонент конвейера `Use` |
| связи объектов | ручная сборка в `main` | контейнер зависимостей |
| контекст запроса | `context.Context` и `*http.Request` | `HttpContext` |
| время жизни ресурса | `defer` в обработчике | область и `IDisposable` |

В Go обёртку задаёт программист:

```go
func logging(next http.Handler) http.Handler {
    return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
        start := time.Now()
        next.ServeHTTP(w, r)
        log.Printf("%s %s %v", r.Method, r.URL.Path, time.Since(start))
    })
}
```

ASP.NET Core делает то же через делегаты и добавляет контейнер и метаданные
маршрута. В C++ готового аналога нет. Разница видна в проверке подлинности.
`UseAuthentication` заполняет `HttpContext.User`, `UseAuthorization` проверяет
политику выбранной конечной точки. Конечная точка известна только после
`UseRouting`, поэтому порядок компонентов меняет результат.

## Ошибки новичков

1. Scoped-сервис попал в singleton.
   Причина: контейнер разрешает scoped-сервис из корня и держит его до остановки.
   Исправление: включите `ValidateScopes`. Затем внедрите `IServiceScopeFactory`.
2. Компонент проверки авторизации стоит до `UseRouting`.
   Причина: маршрутизация ещё не выбрала конечную точку, политика не работает.
   Исправление: поставьте компонент после `UseRouting`.
3. Код вызывает `Run` в середине конвейера.
   Причина: `Run` не вызывает следующий шаг, и остальные компоненты молчат.
   Исправление: замените `Run` на `Use`, если нужен следующий шаг.
4. `IOptionsSnapshot<T>` попал в singleton.
   Причина: scoped-сервис попал в singleton, проверка выдаёт ошибку.
   Исправление: примените `IOptionsMonitor<T>`.
5. Обработчик возвращает `Results.Ok(null)` вместо `Results.NotFound()`.
   Причина: клиент получает ответ 200 с пустым телом.
   Исправление: проверьте результат. Затем верните `Results.NotFound()`.

## Практика

### Задание 1. Повторить конвейер

**Цель:** закрепить порядок вызова компонентов и короткое замыкание.

**Условие:** соберите конвейер из трёх компонентов: журнал, проверка ключа
и конечная точка. Ключ передают в контексте полем `ApiKey`. Компонент проверки
прерывает цепочку при неверном ключе.

**Критерии приёмки:**

- для верного ключа вывод содержит строки `до`, `обработка`, `после`;
- для неверного ключа вывод содержит строки `до`, `отказ`, `после`;
- для неверного ключа строки `обработка` в выводе нет;
- код возврата программы равен `0`.

**Подсказка:** добавьте в контекст поле `ApiKey`.

<details>
<summary>Решение</summary>

```csharp
sealed class Context { public required string ApiKey { get; init; } }

static class Program
{
    private static async Task Main()
    {
        Func<Context, Func<Task>, Task> log = async (_, next) =>
        {
            Console.WriteLine("до");
            await next();
            Console.WriteLine("после");
        };
        // Неверный ключ прерывает цепочку.
        Func<Context, Func<Task>, Task> auth = async (context, next) =>
        {
            if (context.ApiKey == "secret") await next();
            else Console.WriteLine("отказ");
        };
        Func<Context, Func<Task>, Task> endpoint = (_, _) =>
        {
            Console.WriteLine("обработка");
            return Task.CompletedTask;
        };

        Func<Context, Task> pipeline = _ => Task.CompletedTask;
        foreach (var current in new[] { log, auth, endpoint }.Reverse())
        {
            var next = pipeline;
            pipeline = context => current(context, () => next(context));
        }

        await pipeline(new Context { ApiKey = "wrong" });
    }
}
```

Для неверного ключа вывод такой: `до`, `отказ`, `после`.

</details>

### Задание 2. Предсказать время жизни

**Цель:** научиться определять число экземпляров по регистрации.

**Условие:** зарегистрируйте три сервиса. `Clock` — singleton, `State` — scoped,
`Report` — transient. Создайте две области. Затем разрешите каждый сервис
дважды в каждой области. Выведите номер экземпляра.

**Критерии приёмки:**

- `Clock` во всех разрешениях имеет номер 1;
- `State` получает номера 1 и 2, по одному на область;
- `Report` получает номера от 1 до 4;
- код возврата программы равен `0`.

**Подсказка:** считайте экземпляры статическим счётчиком в конструкторе.

<details>
<summary>Решение</summary>

```csharp
var root = new Container();
root.Add(Lifetime.Singleton, _ => new Clock());
root.Add(Lifetime.Scoped, _ => new State());
root.Add(Lifetime.Transient, _ => new Report());

foreach (var request in new[] { 1, 2 })
{
    var scope = root.CreateScope();
    var first = scope.Get<Report>();
    var second = scope.Get<Report>();
    Console.WriteLine($"{request}: state={scope.Get<State>().Number}, report={first.Number}/{second.Number}");
}
```

Классы повторяют устройство из примера главы. Счётчик выдаёт номер при создании.

</details>

### Задание 3. Minimal API с типизированным результатом

**Цель:** научиться возвращать `TypedResults` и описательный код ответа.

**Условие:** создайте проект `dotnet new web`. Добавьте обработчик
`POST /api/orders`. Обработчик принимает `CreateOrderRequest` и возвращает
`201` с заголовком `Location` или `400` при пустом `Number`.

**Критерии приёмки:**

- ответ на корректный запрос имеет код `201`;
- заголовок `Location` содержит `/api/orders/42`;
- пустой `Number` даёт код `400`;
- тело ответа `400` содержит ключ `errors`.

**Подсказка:** примените `TypedResults.Created` и `TypedResults.ValidationProblem`.

<details>
<summary>Решение</summary>

```csharp
IResult Create(CreateOrderRequest request) =>
    string.IsNullOrWhiteSpace(request.Number)
        ? TypedResults.ValidationProblem(new Dictionary<string, string[]>
            { ["Number"] = ["Поле Number обязательно."] })
        : TypedResults.Created("/api/orders/42", new { id = 42, request.Number });

app.MapPost("/api/orders", Create);

public sealed record CreateOrderRequest([property: Required, MaxLength(64)] string Number);
```

Ответ ошибки использует формат `ProblemDetails`. Проверку атрибутов для minimal
API включает `builder.Services.AddValidation()`.

</details>

## Вопросы для самопроверки

1. Какую задачу в `WebApplication` решают `IHost` и `IApplicationBuilder`?
2. Почему `DbContext` нельзя зарегистрировать как singleton?
3. Что произойдёт, если вызвать `Run` перед компонентом журнала?
4. Почему `UseAuthorization` ставят после `UseRouting`?
5. Как маршрутизатор выбирает шаблон, если первый шаблон не прошёл ограничение?
6. В чём разница между `IOptionsSnapshot<T>` и `IOptionsMonitor<T>`?
7. Какие правила включает атрибут `[ApiController]`?

## Что дальше

- [Глава 16. Данные и эксплуатация](16-aspnet-core-data-production.md) — EF Core
  и публикация сервиса.
- [Глава 17. Диагностика и наблюдаемость](../part-8-production/17-diagnostics.md) —
  метрики и трассировка.

## Источники

- [ASP.NET Core fundamentals](https://learn.microsoft.com/aspnet/core/fundamentals/) — host и конфигурация.
- [Dependency injection](https://learn.microsoft.com/aspnet/core/fundamentals/dependency-injection) — времена жизни и области.
- [Middleware](https://learn.microsoft.com/aspnet/core/fundamentals/middleware/) — порядок компонентов.
- [Routing](https://learn.microsoft.com/aspnet/core/fundamentals/routing) — шаблоны и ограничения.
- [Minimal APIs](https://learn.microsoft.com/aspnet/core/fundamentals/minimal-apis) — привязка и `TypedResults`.
- [dotnet/aspnetcore](https://github.com/dotnet/aspnetcore) — исходный код `WebApplication`.
