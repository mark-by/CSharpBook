# Глава 13. Сборки, NuGet, устройство библиотек

> **Что вы изучите:** устройство сборки .NET, метаданные и IL. Версии и сильное
> имя. Загрузку через `AssemblyLoadContext`. Файлы `deps.json` и
> `runtimeconfig.json`. Работу NuGet и создание пакета. Trimming и AOT.
>
> **Уровень:** 🔵 средний.
>
> **Время:** 120 минут.

## Зачем это нужно

В Go единица поставки проста: пакет с исходным кодом в модуле. В C# компилятор
создаёт сборку с IL и метаданными. Сборка ссылается на другие сборки, среда
выполнения загружает их по требованию. Отсюда типичные вопросы. Почему
программа падает с `FileNotFoundException` на чужой машине? Почему обновился
транзитивный пакет? Почему `dotnet pack` положил DLL не туда? Почему trimming
сломал рефлексию? Ответы лежат в устройстве сборки и разрешении зависимостей.

## Теория

### Что такое сборка

Сборка (assembly) — файл `.dll` или `.exe` в формате PE. Внутри четыре части:

| Часть | Содержимое |
|---|---|
| манифест | имя, версия, культура, ссылки на другие сборки, флаги |
| метаданные | таблицы типов, методов, полей, параметров, атрибутов |
| IL | тела методов на промежуточном языке |
| ресурсы | встроенные данные, например строки локализации |

Метаданные и IL хранятся вместе. Поэтому сборка самодостаточна для анализа:
рефлексия читает типы без исходного кода. Компилятор Go такого не создаёт:
в бинарнике нет таблиц типов для общего обхода. Обычная сборка содержит один
модуль и называется однофайловой.

### Идентификатор сборки

Сборку определяет не путь, а идентификатор. У идентификатора четыре поля.
Первое поле содержит простое имя. Второе поле содержит версию. Третье поле
содержит культуру. Четвёртое поле содержит маркер открытого ключа
`PublicKeyToken` для сборок с сильным именем. Полное имя выглядит так:
`System.Private.CoreLib, Version=10.0.0.0, Culture=neutral,
PublicKeyToken=7cec85d7bea7798e`. Среда выполнения ищет сборку по этому имени,
а не по каталогу, откуда её скопировали.

<!-- runnable -->
```csharp
using System.Reflection;

Assembly assembly = Assembly.GetExecutingAssembly();

Console.WriteLine($"Имя: {assembly.GetName().Name}");
Console.WriteLine($"Версия: {assembly.GetName().Version}");
Console.WriteLine($"Файл: {Path.GetFileName(assembly.Location)}");
Console.WriteLine($"Типов: {assembly.GetTypes().Length}");

foreach (AssemblyName reference in assembly.GetReferencedAssemblies())
    Console.WriteLine($"Ссылка: {reference.Name} {reference.Version}");
```

```text
Имя: Program
Версия: 1.0.0.0
Файл: Program.dll
Типов: 1
Ссылка: System.Runtime 10.0.0.0
Ссылка: System.Console 10.0.0.0
```

Версия `1.0.0.0` для однофайлового примера задана по умолчанию. Список ссылок
короткий: компилятор добавляет только использованные сборки платформы. Тип
один: верхнеуровневые операторы стали классом `Program`.

Компилятор выдаёт здесь предупреждения `IL2026` и `IL3000`. `GetTypes()` и
`GetReferencedAssemblies()` помечены атрибутом `RequiresUnreferencedCode`:
trimming может удалить типы и ссылки, которые не видны статическому анализу.

### Версии сборки и версия пакета

В проекте живут три разные версии, и путать их нельзя.

| Свойство | Где видно | Назначение |
|---|---|---|
| `AssemblyVersion` | метаданные, полное имя | идентификатор для загрузчика, обычно `1.0.0.0` |
| `FileVersion` | свойства файла | версия для человека и установщиков |
| `PackageVersion` | имя файла `.nupkg` | версия пакета, по умолчанию равна `Version` |

```xml
<PropertyGroup>
  <AssemblyVersion>1.0.0.0</AssemblyVersion>
  <FileVersion>1.2.3.0</FileVersion>
  <Version>1.2.3</Version>
</PropertyGroup>
```

`AssemblyVersion` меняют редко: она участвует в привязке ссылок, и частая смена
даёт конфликты у потребителей. Версию выпуска задают через `Version`. Среда
выполнения .NET Core не требует точного совпадения версии при загрузке
прикладных сборок: загружается сборка с нужным простым именем. Сборки платформы
при этом унифицируются по одной версии.

### Целевая платформа и multi-targeting

Сборка собирается под целевую платформу (Target Framework Moniker, TFM),
например `net10.0`. TFM определяет доступные API. Проект может собираться
под несколько платформ сразу (`<TargetFrameworks>net8.0;net10.0</TargetFrameworks>`),
различия закрывают условной компиляцией через `#if NET10_0`.

Пакет с несколькими TFM содержит несколько каталогов `lib/`. NuGet выбирает
самый подходящий: потребитель на `net10.0` получает `lib/net10.0`. Если
подходящего каталога нет, restore завершается ошибкой совместимости.

### Сильное имя и PublicKeyToken

Сборку можно подписать сильным именем (strong name). Подпись связывает сборку
с открытым ключом автора. Маркер `PublicKeyToken` — усечённый хеш этого ключа.
Он входит в полное имя и отличает сборки разных авторов с одинаковым именем.

Сильное имя не является границей безопасности в .NET Core. Подпись проверяет
целостность и происхождение, но не мешает загрузить другую сборку с тем же
именем из другого каталога. Для защиты поставки используют подпись пакета
NuGet и проверку источников.

<!-- runnable -->
```csharp
using System.Reflection;
using System.Runtime.Versioning;

Assembly core = typeof(object).Assembly;
AssemblyName name = core.GetName();
byte[] token = name.GetPublicKeyToken() ?? [];

Console.WriteLine($"Полное имя: {name.FullName}");
Console.WriteLine($"PublicKeyToken: {Convert.ToHexString(token).ToLowerInvariant()}");

TargetFrameworkAttribute? tfm = core.GetCustomAttribute<TargetFrameworkAttribute>();
Console.WriteLine($"TFM: {tfm?.FrameworkName}");
```

```text
Полное имя: System.Private.CoreLib, Version=10.0.0.0, Culture=neutral, PublicKeyToken=7cec85d7bea7798e
PublicKeyToken: 7cec85d7bea7798e
TFM: .NETCoreApp,Version=v10.0
```

`System.Private.CoreLib` содержит базовые типы: `object`, `int`, `string`.
Атрибут `TargetFrameworkAttribute` записан в метаданные при сборке. По нему
инструменты узнают платформу без запуска кода.

### Загрузка сборок и AssemblyLoadContext

Среда выполнения загружает сборки в контекст загрузки (AssemblyLoadContext,
ALC). Контекст решает, откуда взять файл и какие зависимости использовать.
У процесса есть контекст по умолчанию, плагины и тестовая среда создают свои.

Контекст изолирует типы. Тип `Program` из двух контекстов даёт два независимых
типа.

<!-- runnable -->
```csharp
using System.Reflection;
using System.Runtime.Loader;

Assembly current = Assembly.GetExecutingAssembly();
string copyDir = Path.Combine(Path.GetTempPath(), "alc-demo");
Directory.CreateDirectory(copyDir);
string copyPath = Path.Combine(copyDir, Path.GetFileName(current.Location));
File.Copy(current.Location, copyPath, overwrite: true);

AssemblyLoadContext context = new("Изолированный", isCollectible: true);
Assembly loaded = context.LoadFromAssemblyPath(copyPath);

Type? currentProgram = current.GetType("Program");
Type? loadedProgram = loaded.GetType("Program");

Console.WriteLine($"Сборка загружена повторно: {loaded.GetName().Name} {loaded.GetName().Version}");
Console.WriteLine($"Контекст: {context.Name}, collectible: {context.IsCollectible}");
Console.WriteLine($"Тот же объект сборки: {ReferenceEquals(current, loaded)}");
Console.WriteLine($"Тот же тип Program: {currentProgram == loadedProgram}");

context.Unload();
Console.WriteLine("Контекст выгружен");
```

```text
Сборка загружена повторно: Program 1.0.0.0
Контекст: Изолированный, collectible: True
Тот же объект сборки: False
Тот же тип Program: False
Контекст выгружен
```

Контекст помечен как collectible. После `Unload()` сборка может освободиться
сборщиком мусора, когда исчезнут все ссылки на её типы.

### NuGet: модели зависимостей

Зависимости хранят в файле проекта:

```xml
<ItemGroup>
  <PackageReference Include="System.Text.Json" Version="10.0.0" />
</ItemGroup>
```

`dotnet restore` читает проекты, скачивает пакеты и строит граф зависимостей.
Результат лежит в `obj/project.assets.json`: точные версии, пути к DLL, группы
по TFM. Сборка использует этот файл, а не сам `csproj`.

Транзитивные зависимости NuGet разрешает по правилу «ближайшая побеждает».
Прямая ссылка проекта имеет приоритет, для транзитивных пакетов выбирается
минимальная подходящая версия. В Go минимальный выбор версии (MVS) поднимает
версию до максимальной из требуемых. Происхождение пакета показывает команда
`dotnet nuget why <проект> <пакет>`.

### Централизованные версии и lock-файл

Версию общего пакета задают в `Directory.Packages.props` в корне решения:

```xml
<Project>
  <PropertyGroup>
    <ManagePackageVersionsCentrally>true</ManagePackageVersionsCentrally>
  </PropertyGroup>
  <ItemGroup>
    <PackageVersion Include="System.Text.Json" Version="10.0.0" />
    <PackageVersion Include="xunit" Version="2.9.3" />
  </ItemGroup>
</Project>
```

Проекты ссылаются без версии: `<PackageReference Include="xunit" />`. Обновление
выполняется в одном файле. В Go версия одна на модуль, в C# версии централизуют
вручную.

Файл блокировки фиксирует точный граф:

```xml
<PropertyGroup>
  <RestorePackagesWithLockFile>true</RestorePackagesWithLockFile>
</PropertyGroup>
```

После restore появляется `packages.lock.json` с версиями и хешами. В CI
запускают `dotnet restore --locked-mode`: сборка падает, если граф изменился
без обновления lock-файла. `go.sum` хранит хеши модулей, а lock-файл NuGet
фиксирует весь разрешённый граф.

### Источники пакетов

Источники задают в `nuget.config`:

```xml
<?xml version="1.0" encoding="utf-8"?>
<configuration>
  <packageSources>
    <clear />
    <add key="local" value="/tmp/nugetdemo/packages" />
  </packageSources>
  <packageSourceMapping>
    <clear />
    <packageSource key="local">
      <package pattern="*" />
    </packageSource>
  </packageSourceMapping>
</configuration>
```

`clear` убирает источники из конфигурации пользователя. `packageSourceMapping`
запрещает брать пакет из источника без совпадения с шаблоном. Без карты
источников restore не находит пакет в локальном каталоге, пишет ошибку
`NU1100` и перечисляет источники, которые не рассматривались.

### Создание пакета

`dotnet pack` собирает проект и упаковывает результат в `.nupkg`, то есть
в ZIP-архив с манифестом и DLL:

```bash
dotnet pack -c Release -o ../packages
```

```text
  Determining projects to restore...
  All projects are up-to-date for restore.
  Contoso.Text -> /tmp/nugetdemo/Contoso.Text/bin/Release/net10.0/Contoso.Text.dll
  Successfully created package '/tmp/nugetdemo/packages/Contoso.Text.1.2.0.nupkg'.
```

Состав пакета показывает `unzip -l`:

```text
      502  12-11-2026 11:04   _rels/.rels
      448  12-11-2026 11:04   Contoso.Text.nuspec
       51  12-11-2026 08:04   README.md
     4096  12-11-2026 08:04   lib/net10.0/Contoso.Text.dll
      520  12-11-2026 11:04   [Content_Types].xml
      621  12-11-2026 11:04   package/services/metadata/core-properties/e9a9fdf9d34947cfb480bd02a75cc69a.psmdcp
```

Манифест `.nuspec` создаёт `dotnet pack` из свойств проекта: `PackageId`,
`Version`, `Authors`, `Description` и группы зависимостей по TFM. Каталог
внутри пакета задаёт назначение файлов:

| Каталог | Назначение |
|---|---|
| `lib/<tfm>/` | реализация для потребителей |
| `ref/<tfm>/` | ссылочная сборка без IL, только для компиляции |
| `analyzers/dotnet/` | анализаторы и генераторы исходного кода |
| `build/` и `buildTransitive/` | цели MSBuild, подключаются к потребителю |
| `runtimes/<rid>/lib/<tfm>/` | платформенная или нативная реализация |

Анализаторы и генераторы подключают с `PrivateAssets="all"`: инструмент нужен
только при сборке и не должен становиться зависимостью потребителя.

Пакет подключают командой `dotnet add package Contoso.Text --version 1.2.0`.
Инструмент пишет три строки `info`: путь установки, совместимость с TFM
и запись `PackageReference` в файл проекта.

### SemVer и поиск уязвимостей

Версии пакетов следуют SemVer: `MAJOR.MINOR.PATCH`. Мажорная версия меняется
при несовместимом изменении API, минорная при добавлении совместимого API,
патч при исправлении ошибки. Суффикс после дефиса (`1.0.0-beta.1`) помечает
предварительную версию, restore не выбирает её без указания. Диапазоны
(`[1.0,2.0)`) допустимы, но дают разный граф на разных машинах.

Уязвимости ищут командой `dotnet list package --vulnerable`. В CI добавляйте
`--include-transitive`: уязвимость часто приходит через транзитивный пакет.

```text
The given project `Demo` has no vulnerable packages given the current sources.
```

### Trimming и AOT

Trimming удаляет неиспользуемый код при публикации и уменьшает размер:

```xml
<PropertyGroup>
  <PublishTrimmed>true</PublishTrimmed>
  <TrimMode>link</TrimMode>
</PropertyGroup>
```

Анализ статический. Рефлексия по строкам ломает его: среда выполнения не знает,
что метод вызван через `GetMethod("Имя")`, и может удалить его. Поэтому API
с рефлексией помечены атрибутом `RequiresUnreferencedCodeAttribute`, а
компилятор выдаёт `IL2026`. Атрибут `DynamicallyAccessedMembers` сообщает,
какие члены типа нужно сохранить:

```csharp
static void PrintMembers(
    [DynamicallyAccessedMembers(DynamicallyAccessedMemberTypes.PublicProperties)] Type type)
{
    foreach (var property in type.GetProperties())
        Console.WriteLine(property.Name);
}
```

Публикация с AOT (`PublishAot`) компилирует IL в машинный код заранее,
без JIT. Рефлексия и генерация кода в рантайме требуют пометок.

## Под капотом

### Формат файла и метаданные

Сборка это PE-файл. Внутри секции `.text` лежат метаданные и IL, заголовок CLI
описывает точки входа в метаданные. Метаданные это таблицы `TypeDef`,
`MethodDef`, `FieldDef`, `MemberRef`, `AssemblyRef`, `CustomAttribute`. Строки
ссылаются друг на друга по индексам, имена лежат в куче строк, сигнатуры
в куче блобов. JIT читает эти таблицы при первом вызове метода.

### Разрешение ссылок при компиляции

Компилятор получает ссылочные сборки (reference assemblies): урезанные сборки
без IL, только публичные типы и сигнатуры. Они лежат в пакете
`Microsoft.NETCore.App.Ref` и в каталоге SDK. Компиляция идёт по ссылочным
сборкам, выполнение по реализации. Поэтому приложение собирается против API
платформы, но не тащит её с собой. Компилятор добавляет `AssemblyRef` для
каждой использованной сборки.

### Запуск и файлы конфигурации

Опубликованное приложение содержит хост (apphost), DLL, `deps.json`
и `runtimeconfig.json`. Первый файл описывает параметры запуска:

```json
{
  "runtimeOptions": {
    "tfm": "net10.0",
    "framework": { "name": "Microsoft.NETCore.App", "version": "10.0.0" }
  }
}
```

`deps.json` описывает граф зависимостей и пути к файлам. Фрагмент реального
файла после подключения пакета:

```json
{
  "targets": {
    ".NETCoreApp,Version=v10.0": {
      "Demo/1.0.0": { "dependencies": { "Contoso.Text": "1.2.0" } },
      "Contoso.Text/1.2.0": {
        "runtime": {
          "lib/net10.0/Contoso.Text.dll": { "assemblyVersion": "1.2.0.0" }
        }
      }
    }
  }
}
```

Хост читает `deps.json` и передаёт список файлов среде выполнения. Контекст
по умолчанию ищет сборку в этом списке. Если сборки нет в списке и рядом
с приложением, загрузка завершается исключением `FileNotFoundException`.

### Порядок разрешения зависимости

1. Проверить, загружена ли сборка с таким именем в этот контекст.
2. Найти запись в `deps.json` и файл по указанному пути.
3. Для сборок платформы взять версию из общего каталога платформы.
4. Вызвать событие `Resolving`, если стандартный поиск не дал результата.
5. Бросить исключение, если сборка не найдена.

Событие `Resolving` позволяет подставить свою сборку. Так работают плагины
и подмена версий в тестах.

```mermaid
flowchart LR
    A[csproj и PackageReference] --> B[dotnet restore]
    B --> C[project.assets.json]
    C --> D[dotnet build]
    D --> E[DLL и deps.json]
    E --> F[apphost]
    F --> G[AssemblyLoadContext.Default]
    G --> H[JIT]
    H --> I[выполнение IL]
    G -. плагин .-> J[свой AssemblyLoadContext]
```

## Сравнение с Go и C++

| Понятие | Go | C# и .NET |
|---|---|---|
| Единица поставки | модуль и пакеты с исходным кодом | сборка с IL и метаданными |
| Файл зависимостей | `go.mod`, `go.sum` | `csproj`, `project.assets.json`, `packages.lock.json` |
| Выбор версии | MVS: максимальная требуемая | прямая ссылка побеждает, транзитивная минимальна |
| Централизация версий | `require` в `go.mod` | `Directory.Packages.props` |
| Локальный кэш | `GOMODCACHE` | `~/.nuget/packages` |
| Вендоринг | `vendor/` | локальный источник и lock-файл |
| Приватный источник | `GOPRIVATE`, `GONOSUMDB` | `nuget.config` с картой источников |
| Идентичность | путь модуля и версия | имя, версия, культура, `PublicKeyToken` |

В C++ единица поставки обычно заголовки и статическая или динамическая
библиотека. Сборка .NET ближе к динамической библиотеке с метаданными.
Компоновка не выполняется: ссылки записываются в манифест, среда выполнения
разрешает их при загрузке. Конфликт версий проявляется при запуске или restore,
а не при компоновке.

## Ошибки новичков

**Путают `AssemblyVersion` и версию пакета.** Смена `AssemblyVersion` на каждый
релиз даёт конфликт у потребителей. Оставляйте её стабильной.

**Забывают `PrivateAssets="all"`.** Пакет с анализатором попадает в зависимости
потребителя и ломает его сборку.

**Игнорируют предупреждения `IL2026`.** Код работает при обычной сборке и падает
после `PublishTrimmed`.

**Запускают без lock-файла.** Диапазоны версий и свежие транзитивные пакеты
дают разный граф на разных машинах. Фиксируйте точные версии.

## Практика

### Задание 1. Вывести данные о своей сборке

**Цель:** научиться читать метаданные запущенной сборки.

**Условие:** напишите программу, которая печатает имя сборки, версию, число типов
и список ссылок. Запустите её файлом через `dotnet run`.

**Критерии приёмки:**

- программа печатает имя `Program`;
- версия равна `1.0.0.0`;
- в списке ссылок есть `System.Runtime` и `System.Console`;
- программа завершается с кодом 0.

**Подсказка:** используйте `Assembly.GetExecutingAssembly()`, `GetName()`
и `GetReferencedAssemblies()`.

<details>
<summary>Решение</summary>

```csharp
using System.Reflection;

Assembly assembly = Assembly.GetExecutingAssembly();
Console.WriteLine($"Имя: {assembly.GetName().Name}");
Console.WriteLine($"Версия: {assembly.GetName().Version}");
Console.WriteLine($"Типов: {assembly.GetTypes().Length}");

foreach (AssemblyName reference in assembly.GetReferencedAssemblies())
    Console.WriteLine($"Ссылка: {reference.Name} {reference.Version}");
```

Компилятор добавляет ссылки по факту вызовов, отдельный список в проекте
не нужен.

</details>

### Задание 2. Загрузить копию сборки в отдельный контекст

**Цель:** увидеть изоляцию типов между контекстами загрузки.

**Условие:** скопируйте текущую сборку во временный каталог и загрузите копию
в новый collectible-контекст. Сравните ссылки на сборку и на тип `Program`.

**Критерии приёмки:**

- `ReferenceEquals(current, loaded)` возвращает `False`;
- сравнение типов `Program` возвращает `False`;
- программа печатает имя контекста и завершается с кодом 0.

**Подсказка:** создайте контекст через `new AssemblyLoadContext("Имя", true)`,
загрузите файл через `LoadFromAssemblyPath`.

<details>
<summary>Решение</summary>

```csharp
using System.Reflection;
using System.Runtime.Loader;

Assembly current = Assembly.GetExecutingAssembly();
string copyDir = Path.Combine(Path.GetTempPath(), "alc-demo");
Directory.CreateDirectory(copyDir);
string copyPath = Path.Combine(copyDir, Path.GetFileName(current.Location));
File.Copy(current.Location, copyPath, overwrite: true);

AssemblyLoadContext context = new("Изолированный", isCollectible: true);
Assembly loaded = context.LoadFromAssemblyPath(copyPath);

Type? currentProgram = current.GetType("Program");
Type? loadedProgram = loaded.GetType("Program");

Console.WriteLine($"Тот же объект сборки: {ReferenceEquals(current, loaded)}");
Console.WriteLine($"Тот же тип Program: {currentProgram == loadedProgram}");

context.Unload();
```

Тип определяется парой «сборка и контекст». Разные контексты дают разные типы
даже для одинакового файла.

</details>

### Задание 3. Собрать пакет и подключить его из локального источника

**Цель:** пройти полный цикл поставки: библиотека, пакет, источник, потребитель.

**Условие:** создайте библиотеку `Contoso.Text` с методом `Reverse`. Соберите
пакет через `dotnet pack`. Подключите пакет в консольный проект через
`nuget.config` с локальным источником. Выведите перевёрнутую строку.

**Критерии приёмки:**

- появился файл `Contoso.Text.1.2.0.nupkg`;
- `dotnet list package` показывает версию `1.2.0` как разрешённую;
- программа печатает перевёрнутую строку;
- `nuget.config` содержит элемент `clear` для источников.

**Подсказка:** задайте `PackageId`, `Version` и `Description` в проекте
библиотеки. Для потребителя создайте отдельный `nuget.config`.

<details>
<summary>Решение</summary>

```csharp
namespace Contoso.Text;

public static class StringTools
{
    public static string Reverse(string value) =>
        new string(value.ToCharArray().Reverse().ToArray());
}
```

```bash
dotnet pack -c Release -o ../packages
dotnet add package Contoso.Text --version 1.2.0
```

```xml
<configuration>
  <packageSources>
    <clear />
    <add key="local" value="../packages" />
  </packageSources>
  <packageSourceMapping>
    <clear />
    <packageSource key="local">
      <package pattern="*" />
    </packageSource>
  </packageSourceMapping>
</configuration>
```

Без карты источников restore не рассматривает локальный каталог и пишет
ошибку `NU1100`.

</details>

## Вопросы для самопроверки

1. Из каких четырёх полей состоит идентификатор сборки?
2. Чем `AssemblyVersion` отличается от версии пакета?
3. Зачем нужен `PublicKeyToken` и почему он не является защитой?
4. Что описывает `deps.json` и кто его читает?
5. Как NuGet выбирает версию транзитивного пакета?
6. Почему trimming ломает рефлексию?

## Что дальше

В следующей главе вы проверите поведение сборок тестами: xUnit, тест-двойники
и замеры производительности. См. [Глава 14](14-testing.md).

Справочник по командам `dotnet` и `nuget` собран в [Приложении A](../appendix/a-language-reference.md).

## Источники

- [Assemblies in .NET](https://learn.microsoft.com/dotnet/standard/assembly/):
  устройство сборки и версии.
- [Assembly versioning](https://learn.microsoft.com/dotnet/standard/assembly/versioning):
  правила версий и привязки.
- [Understanding AssemblyLoadContext](https://learn.microsoft.com/dotnet/core/dependency-loading/understanding-assemblyloadcontext):
  контексты загрузки, порядок поиска сборок, `deps.json`.
- [NuGet documentation](https://learn.microsoft.com/nuget/): restore,
  источники, централизованные версии.
- [Package versioning](https://learn.microsoft.com/nuget/concepts/package-versioning): SemVer.
- [Trimming options](https://learn.microsoft.com/dotnet/core/deploying/trimming/trimming-options)
  и [Native AOT](https://learn.microsoft.com/dotnet/core/deploying/native-aot/):
  `PublishTrimmed`, `PublishAot`.
- [dotnet nuget why](https://learn.microsoft.com/dotnet/core/tools/dotnet-nuget-why).
- Исходный код: [dotnet/runtime](https://github.com/dotnet/runtime), каталоги `src/coreclr/vm`.
