# Приложение C. Источники и план развития

Справочная страница курса. Здесь собраны ссылки на документацию, исходный код
и книги, а также план обучения после курса.

## Официальная документация

Начинайте с этих разделов. Документация Microsoft обновляется вместе с версией
платформы, поэтому проверяйте её перед работой с новой версией .NET.

| Раздел | Ссылка | Что смотреть |
|---|---|---|
| C# Guide | [learn.microsoft.com/dotnet/csharp](https://learn.microsoft.com/en-us/dotnet/csharp/) | язык, `async`, LINQ, записи |
| Справочник языка | [csharp/language-reference](https://learn.microsoft.com/en-us/dotnet/csharp/language-reference/) | ключевые слова, операторы, типы |
| Спецификация C# | [language-specification](https://learn.microsoft.com/en-us/dotnet/csharp/language-reference/language-specification/) | точные правила языка |
| .NET Guide | [learn.microsoft.com/dotnet](https://learn.microsoft.com/en-us/dotnet/) | среда выполнения, память, диагностика |
| ASP.NET Core | [aspnet/core](https://learn.microsoft.com/en-us/aspnet/core/) | host, DI, middleware, Minimal API |
| EF Core | [ef/core](https://learn.microsoft.com/en-us/ef/core/) | `DbContext`, запросы, миграции |
| Базовые библиотеки | [dotnet/standard](https://learn.microsoft.com/en-us/dotnet/standard/) | коллекции, строки, I/O, сериализация |

Для сравнения версий смотрите страницу
[What's new in C#](https://learn.microsoft.com/en-us/dotnet/csharp/whats-new/).
Там перечислены изменения языка по выпускам.

## Исходный код

Исходный код объясняет поведение точнее документации. Читайте тесты рядом
с реализацией: они показывают граничные случаи.

| Репозиторий | Что искать |
|---|---|
| [dotnet/runtime](https://github.com/dotnet/runtime) | `System.Private.CoreLib`, GC, JIT, `Task`, `Span<T>` |
| [dotnet/aspnetcore](https://github.com/dotnet/aspnetcore) | конвейер запроса, DI, Minimal API, `WebApplicationFactory` |
| [dotnet/efcore](https://github.com/dotnet/efcore) | построение SQL, отслеживание изменений, провайдер SQLite |
| [dotnet/roslyn](https://github.com/dotnet/roslyn) | компилятор, анализаторы, источник-генераторы |

Начните с каталога `src/libraries/System.Private.CoreLib/src/System` в
`dotnet/runtime`. Там лежат реализации базовых типов. Для `async` смотрите
`System/Runtime/CompilerServices/AsyncTaskMethodBuilder.cs`.

## Книги

| Книга | Автор | Зачем читать |
|---|---|---|
| [CLR via C#](https://books.google.com/books?isbn=0735667454) | Джеффри Рихтер | устройство CLR, типы, память, потоки |
| [C# in Depth](https://www.manning.com/books/c-sharp-in-depth-fourth-edition) | Джон Скит | эволюция языка и точная семантика конструкций |
| [Pro .NET Memory Management](https://link.springer.com/book/10.1007/978-1-4842-4027-4) | Конрад Кокоса | куча, GC, раскладка объектов, профилирование |
| [Writing High-Performance .NET Code](https://www.writinghighperf.net/) | Бен Уотсон | замеры, аллокации, оптимизация горячих путей |

«CLR via C#» объясняет решения платформы, которые в документации даны как факт.
«Pro .NET Memory Management» дополняет главу о сборке мусора деталями
поколений и сегментов.

## Блоги и видео

| Автор или канал | Ссылка | Тема |
|---|---|---|
| Stephen Toub | [devblogs.microsoft.com/dotnet/author/toub](https://devblogs.microsoft.com/dotnet/author/toub/) | `async`, производительность, разборы кода |
| David Fowler | [github.com/davidfowl](https://github.com/davidfowl) | ASP.NET Core, архитектура сервисов |
| Nick Craver | [nickcraver.com](https://nickcraver.com/blog/) | эксплуатация, метрики, Stack Overflow |
| .NET Blog | [devblogs.microsoft.com/dotnet](https://devblogs.microsoft.com/dotnet/) | выпуски, изменения платформы |
| Dotnetos | [dotnetos.org](https://dotnetos.org/) | конференции о производительности .NET |
| Andrey Akinshin | [aakinshin.net](https://aakinshin.net/) | статистика замеров, BenchmarkDotNet |

Статьи Stephen Toub о `async` и о производительности LINQ длинные. Читайте их
с открытым исходным кодом и примером на своей машине.

## План развития после курса

Курс даёт базу. Дальше выбирайте направление по задачам, которые решаете.
Ниже пять тем с точками входа.

### Базовые библиотеки

Разберите пространства `System.Collections.Generic`, `System.Buffers`,
`System.Text.Json` и `System.IO.Pipelines`. Понимание `ArrayPool<T>`,
`IBufferWriter<T>` и `PipeReader` убирает большую часть лишних аллокаций.
Начните с [обзора базовых библиотек](https://learn.microsoft.com/en-us/dotnet/standard/).

### Native AOT

Компиляция в машинный код заранее убирает JIT и ускоряет старт. Цена в том,
что рефлексия и динамическая загрузка ограничены. Смотрите
[Native AOT deployment](https://learn.microsoft.com/en-us/dotnet/core/deploying/native-aot/)
и проверяйте библиотеки на совместимость с trimming.

### Источник-генераторы

Генератор читает код во время сборки и создаёт новые файлы. Так убирают
рефлексию и ручной шаблонный код. Начните с
[обзора источник-генераторов](https://learn.microsoft.com/en-us/dotnet/csharp/roslyn-sdk/source-generators-overview).
Сравните сгенерированный код с ручным и измерьте разницу.

### gRPC

gRPC даёт строгий контракт, потоковую передачу и компактный протокол.
В .NET сервер строят на ASP.NET Core, клиент на `Grpc.Net.Client`. Смотрите
[gRPC в ASP.NET Core](https://learn.microsoft.com/en-us/aspnet/core/grpc/).
Сравните с JSON поверх HTTP по размеру сообщения и задержке.

### Orleans

Orleans это платформа виртуальных акторов для распределённых сервисов.
Она даёт размещение акторов, состояние и восстановление после сбоя. Смотрите
[документацию Orleans](https://learn.microsoft.com/en-us/dotnet/orleans/).
Начните с одного кластера на локальной машине.

## Как читать исходный код

1. Найдите тип через поиск по репозиторию.
2. Прочитайте публичный контракт и комментарии.
3. Откройте тесты этого типа.
4. Запустите небольшой пример и проверьте вывод.

Исходный код отвечает на вопрос «как это работает». Документация отвечает
на вопрос «как этим пользоваться». Для решения нужны оба ответа.
