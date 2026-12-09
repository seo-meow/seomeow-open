import type { ExtensionManifest } from "@seomeow/sdk"
import { IS_AI_READY_URL, MAX_BOT_URL } from "./config.js"
import type { Lang } from "./i18n.js"
import { STARTER_REF, STARTER_REPO } from "./quickstart.js"

/**
 * Human copy the manifest does not carry: an English display name and the
 * "how to connect" flow in plain words. Keyed by extension id. Extensions without an entry
 * (third-party ones) get a generic flow built from the manifest, so a new registry entry
 * shows up on the site without touching this file.
 */

type Text = Record<Lang, string>

export type ConnectMode =
  /** Works for every connected channel, nothing to do. */
  | "auto"
  /** Owner turns it on in the SeoMeow dashboard. */
  | "dashboard"
  /** Owner follows steps elsewhere (a bot, a code snippet, a URL). */
  | "manual"
  /** Not available yet. */
  | "soon"

export interface ChannelLink {
  label: Text
  /** Path on the channel's blog, e.g. "/sitemap.xml". */
  path: string
}

export interface Guide {
  nameEn?: string
  mode: ConnectMode
  /** Short label for the connect block; defaults to the mode's label. */
  modeLabel?: Text
  steps: Text[]
  /** Optional note under the steps (limits, what is not ready yet). */
  note?: Text
  /** "Check it on your channel" links built from a channel name. */
  channelLinks?: ChannelLink[]
  /** Interactive block on the page. */
  widget?: "embed" | "settings-preview"
  /** External call to action; href null = the link is not known yet, the button is disabled with "soon". */
  action?: { label: Text; href: string | null }
  /** Extra facts for the developer block (data source, privacy). */
  devNotes?: { label: Text; text: Text }[]
  /**
   * Works today only as a service in this repository that a developer runs; the dashboard has no
   * part of it yet. The page shows «Для разработчиков» next to «Бета», and step 3 of the connect
   * block runs the service (`demo`: the command inside extensions/<id>) instead of sending the
   * author to the dashboard.
   */
  developer?: { demo: string; local?: boolean }
  /**
   * The price is not decided yet. The pill shows the manifest's pricing with "price to be
   * confirmed" (paid: «Платно, цена уточняется»; none: «Цена уточняется»), never a bare «Платно».
   */
  pricePending?: boolean
  /** Step 3 line of an auto-mode extension when the generic "on by default" text is not true. */
  step3Note?: Text
}

export { MAX_BOT_URL }

export const CONNECT_CHANNEL: Text = {
  ru: "Подключи Telegram-канал к SeoMeow: у канала появится блог на адресе <канал>.seomeow.com.",
  en: "Connect your Telegram channel to SeoMeow: the channel gets a blog at <channel>.seomeow.com.",
}
const NOTHING_TO_DO: Text = {
  ru: "Больше ничего делать не нужно - расширение работает само для каждого поста.",
  en: "Nothing else to do: the extension works on its own for every post.",
}
/**
 * The first step of every developer-only extension (Guide.developer): where the service comes from.
 * The branch is STARTER_REF (feat/phase-0 until PR #1 is merged, then main).
 */
const GET_SERVICE: Text = {
  ru: `Получи сервис из открытого репозитория (нужны git и Node.js 20+): git clone -b ${STARTER_REF} https://github.com/${STARTER_REPO}, cd seomeow-open, npm install. Пока сервис в ветке ${STARTER_REF} (PR #1 на ревью), а не в main. Дальше все команды - из папки extensions/<id> этого расширения.`,
  en: `Get the service from the open repository (needs git and Node.js 20+): git clone -b ${STARTER_REF} https://github.com/${STARTER_REPO}, cd seomeow-open, npm install. For now the service is on the ${STARTER_REF} branch (PR #1 in review), not in main. Every command below runs in this extension's extensions/<id> folder.`,
}
const SOON_STEP: Text = {
  ru: "Расширение в разработке. Когда оно заработает, здесь появится инструкция, а статус сменится на «Работает».",
  en: "The extension is in development. When it goes live, the instructions appear here and the status changes to “Live”.",
}

/**
 * Core extensions: on for every blog, no switch (backend `seomeow.extensions.core`, default
 * `sitemap,llms-txt,ads-erid`; turning one off is 409). The site shows the «Основа» pill for them.
 */
export const CORE_IDS = ["sitemap", "llms-txt", "ads-erid"] as const

export function isCoreExtension(id: string): boolean {
  return (CORE_IDS as readonly string[]).includes(id)
}

const CORE_MODE: Text = {
  ru: "Основа, всегда включено: работает само для каждого блога, выключить нельзя",
  en: "Core, always on: works on its own for every blog, cannot be turned off",
}
const CORE_NOTE: Text = {
  ru: "Выключить нельзя: это основа для каждого блога. Без карты сайта и llms.txt поисковики и ИИ-ассистенты находят посты хуже. В кабинете у расширения метка «Основа, всегда включено» вместо переключателя.",
  en: "It cannot be turned off: it is core for every blog. Without a sitemap and llms.txt, search engines and AI assistants find posts less well. In the dashboard the extension has the “Core, always on” label instead of a switch.",
}
const CORE_OFF_NOTE: { label: Text; text: Text } = {
  label: { ru: "Если выключено", en: "When it is off" },
  text: {
    ru: "Выключить нельзя. API расширений отдаёт его с core: true и enabled: true для каждого канала; PUT с enabled: false - 409 extension-core-always-enabled. Блог не спрашивает API расширений, прежде чем отдать эти файлы или скрыть рекламный пост, поэтому настройка backend его не отключит. Настроек нет.",
    en: "It cannot be turned off. The extensions API lists it with core: true and enabled: true for every channel; PUT with enabled: false is 409 extension-core-always-enabled. The blog does not ask the extensions API before serving these files or hiding an ad post, so no backend setting turns it off. No settings.",
  },
}

export const GUIDES: Record<string, Guide> = {
  indexnow: {
    mode: "auto",
    modeLabel: { ru: "Работает само для каждого блога; выключение в кабинете - скоро", en: "Works on its own for every blog; turning it off in the dashboard is coming soon" },
    steps: [
      CONNECT_CHANNEL,
      {
        ru: "Каждый новый или изменённый пост SeoMeow сам отправляет в Яндекс, Bing и другие поисковики по протоколу IndexNow, а Google получает обновлённую карту сайта. Делать ничего не нужно.",
        en: "SeoMeow sends every new or updated post to Yandex, Bing and other engines via IndexNow on its own, and Google gets the updated sitemap. Nothing to do.",
      },
      {
        ru: "Не хочешь, чтобы посты сами уходили в поисковики (например, блог тестовый)? Открой кабинет блога, раздел «Расширения», и выключи «IndexNow». Включить обратно можно там же. Бета: переключатель заработает после запуска расширений в кабинете, а пока IndexNow работает для всех блогов.",
        en: "Don't want posts to go to search engines on their own (say, a test blog)? Open your blog's dashboard, the “Extensions” section, and turn “IndexNow” off. Turn it back on in the same place. Beta: the switch starts working once extensions launch in the dashboard; until then IndexNow works for every blog.",
      },
    ],
    note: {
      ru: "Выключение не убирает блог из поиска: карта сайта работает, поисковики найдут новые посты при обходе, только позже. Посты, опубликованные пока IndexNow выключен, задним числом не отправляются, а уже отправленные остаются у поисковиков.",
      en: "Turning it off does not remove the blog from search: the sitemap keeps working and engines find new posts when they crawl, only later. Posts published while IndexNow is off are not sent afterwards, and what was sent stays with the engines.",
    },
    channelLinks: [{ label: { ru: "Карта сайта", en: "Sitemap" }, path: "/sitemap.xml" }],
    devNotes: [
      {
        label: { ru: "Данные", en: "Data" },
        text: {
          ru: "Публичный API не используется. Сервис indexnow получает событие post.changed из внутренней очереди SeoMeow и отправляет адрес поста; ключ IndexNow лежит в блоге по адресу /indexnow-<ключ>.txt.",
          en: "No public API calls. The indexnow service gets post.changed from SeoMeow's internal queue and submits the post's address; the IndexNow key file is served by the blog at /indexnow-<key>.txt.",
        },
      },
      {
        label: { ru: "Если выключено", en: "When it is off" },
        text: {
          ru: "Бета, на ревью и за флагами: после запуска сервис будет раз в минуту читать у backend список каналов, где расширение выключено, и пропускать их посты без запроса к поисковикам. По умолчанию расширение включено: канал, который ничего не сохранял, индексируется. Сейчас выключить нельзя, посты всех каналов отправляются.",
          en: "Beta, in review and behind flags: after launch the service will read from the backend once a minute the channels that turned the extension off and skip their posts without a request to any engine. On by default: a channel that never saved it is indexed. Today it cannot be turned off: every channel's posts are sent.",
        },
      },
      {
        label: { ru: "Поисковики", en: "Engines" },
        text: {
          ru: "Участники IndexNow по списку indexnow.org (Яндекс, Bing, Naver, Seznam, Yep, Amazon и другие) и Google через карту сайта. Сколько и когда проиндексировать, решает поисковик.",
          en: "IndexNow participants from indexnow.org's list (Yandex, Bing, Naver, Seznam, Yep, Amazon and others) and Google through the sitemap. What and when to index is up to each engine.",
        },
      },
    ],
  },
  sitemap: {
    mode: "auto",
    modeLabel: CORE_MODE,
    steps: [
      CONNECT_CHANNEL,
      {
        ru: "Больше ничего делать не нужно: у блога сразу есть карта сайта. В sitemap.xml - главная, разделы, подборки и посты за последние 90 дней, в sitemap-archive.xml - посты старше. Обе ссылки записаны в robots.txt, а общий индекс seomeow.com/sitemap.xml перечисляет карты каждого блога.",
        en: "Nothing else to do: the blog has a sitemap right away. sitemap.xml lists the home page, sections, tag pages and the posts of the last 90 days; sitemap-archive.xml lists the older posts. Both are named in robots.txt, and the seomeow.com/sitemap.xml index lists every blog's sitemaps.",
      },
      {
        ru: "Пост, закрытый от поиска (короткий, анонс чужой статьи, реклама, розыгрыш или ручной noindex в кабинете), в карту не попадает. Чтобы вернуть пост в карту, открой его в кабинете, раздел «Посты и аналитика», и сними noindex.",
        en: "A post closed to search (a short post, an announcement of someone else's article, an ad, a giveaway or a manual noindex in the dashboard) is left out. To bring a post back, open it in the dashboard, the “Posts and analytics” section, and remove the noindex.",
      },
    ],
    note: CORE_NOTE,
    channelLinks: [
      { label: { ru: "Карта сайта", en: "Sitemap" }, path: "/sitemap.xml" },
      { label: { ru: "Архив карты сайта", en: "Sitemap archive" }, path: "/sitemap-archive.xml" },
      { label: { ru: "robots.txt", en: "robots.txt" }, path: "/robots.txt" },
    ],
    devNotes: [
      {
        label: { ru: "Где работает", en: "Where it runs" },
        text: {
          ru: "Ядро SeoMeow: блог (Next.js, приватный репозиторий blogs) отдаёт /sitemap.xml и /sitemap-archive.xml на хосте каждого блога и строит их из публичного списка постов канала. lastmod - дата самого нового поста на странице, а не время запроса. Публичного API для своей версии карты нет: читай посты через GET /api/v1/posts.",
          en: "The SeoMeow core: the blog (Next.js, private repository blogs) serves /sitemap.xml and /sitemap-archive.xml on each blog's host and builds them from the channel's public post list. lastmod is the date of the newest post on the page, not the request time. There is no public API for your own sitemap: read posts with GET /api/v1/posts.",
        },
      },
      CORE_OFF_NOTE,
    ],
  },
  "llms-txt": {
    mode: "auto",
    modeLabel: CORE_MODE,
    steps: [
      CONNECT_CHANNEL,
      {
        ru: "Больше ничего делать не нужно: на адресе блога сразу есть файл /llms.txt. В нём название и описание канала, ссылка на Telegram, число подписчиков и постов, разделы блога, подборки по темам и до 200 последних постов со ссылками и короткими описаниями.",
        en: "Nothing else to do: the blog has an /llms.txt file right away. It has the channel's name and description, the Telegram link, the number of subscribers and posts, the blog's sections, tag pages and up to 200 latest posts with links and short descriptions.",
      },
      {
        ru: "ИИ-ассистенты и ИИ-поиск, которые читают llms.txt, быстрее понимают, о чём блог, и ссылаются на нужные посты. Посты, закрытые от поиска, в файл не попадают, как и в карту сайта.",
        en: "AI assistants and AI search that read llms.txt understand faster what the blog is about and link to the right posts. Posts closed to search are left out, as in the sitemap.",
      },
    ],
    note: CORE_NOTE,
    channelLinks: [{ label: { ru: "Файл llms.txt", en: "llms.txt file" }, path: "/llms.txt" }],
    devNotes: [
      {
        label: { ru: "Где работает", en: "Where it runs" },
        text: {
          ru: "Ядро SeoMeow: блог (Next.js, приватный репозиторий blogs) отдаёт /llms.txt на хосте каждого блога из публичных данных канала (канал, первые 200 постов, подборки). Кэш - час. Если backend недоступен, ответ 503 с Retry-After, а не пустой файл. Учитывать llms.txt или нет, решает каждый ИИ-сервис сам.",
          en: "The SeoMeow core: the blog (Next.js, private repository blogs) serves /llms.txt on each blog's host from the channel's public data (the channel, the first 200 posts, tag pages). Cached for an hour. When the backend is down the answer is 503 with Retry-After, not an empty file. Whether to use llms.txt is up to each AI service.",
        },
      },
      CORE_OFF_NOTE,
    ],
  },
  "ads-erid": {
    nameEn: "Ad labelling",
    mode: "auto",
    modeLabel: CORE_MODE,
    steps: [
      CONNECT_CHANNEL,
      {
        ru: "Публикуй рекламные посты в Telegram с маркировкой как обычно. SeoMeow находит токен erid (в тексте или в ссылке, например ?erid=...) и ИНН рекламодателя в строке со словом «Реклама».",
        en: "Publish ad posts in Telegram with their labelling as usual. SeoMeow finds the erid token (in the text or in a link, for example ?erid=...) and the advertiser's tax id (ИНН) in a line with the word «Реклама».",
      },
      {
        ru: "Такой пост не публикуется в блоге: на сайте его нет (страница отвечает 404), в карте сайта и llms.txt тоже. В Telegram пост остаётся как был. В кабинете, раздел «Посты и аналитика», у него «Виден: Нет» и «Модерация: Реклама», подсказка объясняет, что нашлось.",
        en: "Such a post is not published on the blog: it is not on the site (the page answers 404), nor in the sitemap or llms.txt. In Telegram the post stays as it was. In the dashboard, the “Posts and analytics” section shows it as “Visible: No” and “Moderation: Ad”, with a hint about what was found.",
      },
    ],
    note: {
      ru: "Выключить нельзя: это основа для каждого блога, в кабинете у расширения метка «Основа, всегда включено». Пост, который кончается строкой «Реклама» без erid и ИНН, открывается, но закрыт от поиска (noindex) и не попадает в карту сайта. Известное ограничение: сейчас поиск erid срабатывает и на слова, внутри которых есть эти буквы (например, meridian), и такой пост тоже скрывается.",
      en: "It cannot be turned off: it is core for every blog, and the dashboard shows the “Core, always on” label. A post that ends with a «Реклама» line, without erid or tax id, opens but is closed to search (noindex) and left out of the sitemap. Known limit: today the erid search also fires on words that contain these letters (for example, meridian), and such a post is hidden too.",
    },
    devNotes: [
      {
        label: { ru: "Где работает", en: "Where it runs" },
        text: {
          ru: "Ядро SeoMeow: backend (приватный), модуль post/moderation-ads-erid, при сохранении поста кладёт ему модерацию ADS с найденными erid и ИНН. Пост с модерацией публичный API не отдаёт: GET /api/v1/posts/{slug} - 404, в списке постов его нет. Сторонняя версия не может скрыть пост: публичный API только читает.",
          en: "The SeoMeow core: the backend (private), module post/moderation-ads-erid, adds an ADS moderation with the found erid and tax id when a post is saved. The public API does not return a moderated post: GET /api/v1/posts/{slug} is 404 and the post is not in the list. A third-party version cannot hide a post: the public API is read-only.",
        },
      },
      CORE_OFF_NOTE,
    ],
  },
  "youtube-transcript": {
    nameEn: "YouTube transcripts",
    mode: "auto",
    pricePending: true,
    modeLabel: { ru: "Работает само для каждого блога; выключение в кабинете - скоро", en: "Works on its own for every blog; turning it off in the dashboard is coming soon" },
    steps: [
      CONNECT_CHANNEL,
      {
        ru: "Публикуй пост со ссылкой на видео YouTube (вида youtube.com/watch?v=...). SeoMeow сам возьмёт субтитры видео, и вскоре после публикации под видео в блоге появится блок «Полный транскрипт видео». Делать ничего не нужно.",
        en: "Publish a post with a link to a YouTube video (like youtube.com/watch?v=...). SeoMeow takes the video's subtitles on its own, and soon after publishing the blog shows a “Full video transcript” block under the video. Nothing to do.",
      },
      {
        ru: "Не хочешь показывать расшифровки (например, видео не твои)? Открой кабинет блога, раздел «Расширения», и выключи «Расшифровка YouTube». Расшифровки пропадут из блога, но не удалятся: включишь обратно - вернутся. Бета: переключатель заработает после запуска расширений в кабинете, а пока расшифровка работает для всех блогов.",
        en: "Don't want to show transcripts (say, the videos are not yours)? Open your blog's dashboard, the “Extensions” section, and turn “YouTube transcripts” off. The transcripts disappear from the blog but are not deleted: turn it back on and they return. Beta: the switch starts working once extensions launch in the dashboard; until then transcripts work for every blog.",
      },
    ],
    note: {
      ru: "Расшифровка берётся из субтитров видео на YouTube (авторских или автоматических): если у видео их нет, расшифровки не будет. Пока распознаются ссылки youtube.com и www.youtube.com, короткие youtu.be и m.youtube.com - нет. Видео из постов, опубликованных пока расширение выключено, получат расшифровку после включения.",
      en: "The transcript comes from the video's YouTube subtitles (the author's or automatic ones): a video without subtitles gets no transcript. For now links to youtube.com and www.youtube.com are recognized, short youtu.be and m.youtube.com links are not. Videos of posts published while the extension is off get their transcripts once it is on again.",
    },
    devNotes: [
      {
        label: { ru: "Данные", en: "Data" },
        text: {
          ru: "Расшифровку делает ядро SeoMeow: backend находит в посте ссылки YouTube и берёт субтитры у сервиса transcript. Публичный API: GET /api/v1/posts/{slug}/resources отдаёт у видео поле transcript (поле content - краткое содержание - сейчас не заполняется). MCP: get_post отдаёт расшифровку ИИ-ассистенту.",
          en: "The SeoMeow core does the transcript: the backend finds YouTube links in a post and takes the subtitles from the transcript service. Public API: GET /api/v1/posts/{slug}/resources returns the video's transcript field (the content field, a summary, is not filled today). MCP: get_post gives the transcript to the AI assistant.",
        },
      },
      {
        label: { ru: "Если выключено", en: "When it is off" },
        text: {
          ru: "Бета, на ревью и за флагами: после запуска backend не будет запрашивать расшифровки для видео канала, а блог и API будут отдавать видео без transcript. Сохранённые расшифровки не удаляются и вернутся при включении. По умолчанию расширение включено. Сейчас выключить нельзя.",
          en: "Beta, in review and behind flags: after launch the backend will not request transcripts for the channel's videos, and the blog and the API will return the videos without transcript. Stored transcripts are not deleted and return when it is turned on. On by default. Today it cannot be turned off.",
        },
      },
      {
        label: { ru: "Поиск и ИИ", en: "Search and AI" },
        text: {
          ru: "Сейчас текст расшифровки попадает в страницу только после нажатия на блок, поэтому поисковики его не видят. После запуска расширений (бета) текст будет в HTML страницы сразу, в свёрнутом блоке. Что и когда проиндексировать, решает поисковик.",
          en: "Today the transcript text gets into the page only after a click on the block, so search engines do not see it. After extensions launch (beta) the text is in the page's HTML at once, in a collapsed block. What and when to index is up to each engine.",
        },
      },
    ],
  },
  "ai-alt": {
    nameEn: "AI alt text for images",
    mode: "auto",
    modeLabel: {
      ru: "Новые описания сейчас не создаются (пауза с января 2026): блог показывает только сделанные раньше. Выключение в кабинете - скоро",
      en: "New descriptions are not being made now (paused since January 2026): the blog shows only the ones made earlier. Turning it off in the dashboard is coming soon",
    },
    step3Note: {
      ru: "Новые описания сейчас не создаются: на блоге остаются только сделанные раньше. Переключатель в кабинете заработает после запуска расширений (бета).",
      en: "New descriptions are not being made now: the blog keeps only the ones made earlier. The dashboard switch starts working once extensions launch (beta).",
    },
    steps: [
      CONNECT_CHANNEL,
      {
        ru: "Публикуй посты с фото как обычно. Если у фото есть описание от ИИ, блог ставит его в атрибут alt - это текст о том, что на картинке, его читают поисковики, ИИ-ассистенты и программы экранного доступа для незрячих. Делать ничего не нужно.",
        en: "Publish posts with photos as usual. When a photo has an AI description, the blog puts it into the alt attribute - text about what the image shows, read by search engines, AI assistants and screen readers. Nothing to do.",
      },
      {
        ru: "Бета: создание новых описаний сейчас на паузе. Описание есть только у фото, для которых его сделали раньше, у остальных фото стоит общая подпись «Фотография поста».",
        en: "Beta: making new descriptions is paused for now. Only photos that got a description earlier have one; the other photos get the plain alt “Фотография поста” (“Post photo”).",
      },
      {
        ru: "Не хочешь описаний от ИИ (например, они неточные)? Открой кабинет блога, раздел «Расширения», и выключи «AI-alt для картинок». Описания пропадут из блога, но не удалятся: включишь обратно - вернутся. Бета: переключатель заработает после запуска расширений в кабинете.",
        en: "Don't want AI descriptions (say, they are inaccurate)? Open your blog's dashboard, the “Extensions” section, and turn “AI-alt для картинок” off. The descriptions disappear from the blog but are not deleted: turn it back on and they return. Beta: the switch starts working once extensions launch in the dashboard.",
      },
    ],
    note: {
      ru: "Есть ли описание у фото, видно в коде страницы поста (атрибут alt у картинки) или через ИИ-чат: MCP get_post показывает описания картинок поста.",
      en: "Whether a photo has a description shows in the post page's code (the image's alt attribute) or through an AI chat: MCP get_post lists the image descriptions of a post.",
    },
    devNotes: [
      {
        label: { ru: "Данные", en: "Data" },
        text: {
          ru: "Описания хранит ядро SeoMeow (backend, таблица ресурсов поста). Публичный API: GET /api/v1/posts/{slug}/resources отдаёт у картинки поле alt (или null). MCP: get_post отдаёт описания ИИ-ассистенту. Задача, которая пишет новые описания, в ядре сейчас не запускается.",
          en: "The SeoMeow core keeps the descriptions (backend, the post's resources table). Public API: GET /api/v1/posts/{slug}/resources returns the image's alt field (or null). MCP: get_post gives the descriptions to the AI assistant. The task that writes new descriptions is not running in the core today.",
        },
      },
      {
        label: { ru: "Если выключено", en: "When it is off" },
        text: {
          ru: "Бета, на ревью и за флагами: после запуска API будет отдавать картинки канала с alt: null, блог поставит общую подпись «Фотография поста», описание поста от ИИ не будет учитывать описания картинок. Сохранённые описания не удаляются и вернутся при включении. По умолчанию расширение включено. Сейчас выключить нельзя.",
          en: "Beta, in review and behind flags: after launch the API will return the channel's images with alt: null, the blog will use the plain alt “Фотография поста”, and the AI post description will not use the image descriptions. Stored descriptions are not deleted and return when it is turned on. On by default. Today it cannot be turned off.",
        },
      },
      {
        label: { ru: "Поиск и ИИ", en: "Search and AI" },
        text: {
          ru: "Описание стоит прямо в HTML страницы (атрибут alt), его видят поисковики и программы экранного доступа. У фото без описания общая подпись «Фотография поста» ничего не говорит о картинке. Что и когда проиндексировать, решает поисковик.",
          en: "The description is right in the page's HTML (the alt attribute), so search engines and screen readers see it. For a photo without one, the plain alt “Фотография поста” says nothing about the image. What and when to index is up to each engine.",
        },
      },
    ],
  },
  rss: {
    nameEn: "RSS",
    mode: "dashboard",
    modeLabel: { ru: "Включается в кабинете, адрес ленты вставляется в читалку или бота", en: "Turn it on in the dashboard, paste the feed address into a reader or a bot" },
    steps: [
      {
        ru: "RSS - это лента новых постов блога: читалки, Telegram-боты и сервисы рассылок сами забирают из неё свежие посты.",
        en: "RSS is a feed of the blog's new posts: feed readers, Telegram bots and newsletter services pick up fresh posts from it by themselves.",
      },
      {
        ru: "Открой кабинет своего блога, раздел «Расширения», и включи «RSS».",
        en: "Open your blog's dashboard, the “Extensions” section, and turn on “RSS”.",
      },
      {
        ru: "По желанию в «Настройках» той же карточки выбери, сколько последних постов держать в ленте и давать ли полный текст или только начало поста, и нажми «Сохранить».",
        en: "Optionally, in the card's “Settings”, choose how many latest posts the feed keeps and whether it carries the full text or just the opening of each post, then press “Save”.",
      },
      {
        ru: "Нажми «Скопировать адрес»: адрес ленты выглядит так: https://<канал>.seomeow.com/rss.",
        en: "Press “Copy address”: the feed address looks like https://<channel>.seomeow.com/rss.",
      },
      {
        ru: "Вставь адрес туда, где нужны посты. RSS-читалка (Feedly, Inoreader): «Добавить ленту» или «Follow» и вставить адрес. Telegram: любой бот для RSS, который принимает адрес ленты. Рассылки: сервисы с рассылкой по RSS (например, RSS-кампании в Mailchimp). Автоматизации: Zapier или Make.",
        en: "Paste the address where the posts should go. A feed reader (Feedly, Inoreader): “Add feed” or “Follow” and paste the address. Telegram: any RSS bot that takes a feed address. Newsletters: services that send emails from RSS (for example, RSS campaigns in Mailchimp). Automations: Zapier or Make.",
      },
    ],
    note: {
      ru: "Выключишь расширение - ссылки на ленту пропадут из блога, а адреса /rss, /atom и /feed.json будут отвечать «не найдено». Включишь снова - лента вернётся с теми же настройками. Бета: адреса заработают после запуска сервиса лент.",
      en: "Turn the extension off and the feed links disappear from the blog, while /rss, /atom and /feed.json answer “not found”. Turn it on again and the feed comes back with the same settings. Beta: the addresses go live after the feed service launches.",
    },
    channelLinks: [
      { label: { ru: "RSS", en: "RSS" }, path: "/rss" },
      { label: { ru: "Atom", en: "Atom" }, path: "/atom" },
      { label: { ru: "JSON Feed", en: "JSON Feed" }, path: "/feed.json" },
    ],
    devNotes: [
      {
        label: { ru: "Данные", en: "Data" },
        text: {
          ru: "Только публичный API блога: /api/v1/channel, /api/v1/posts, /api/v1/posts/<slug> и /api/v1/extensions (включено ли расширение у канала). Без ключей и cookies, событий нет.",
          en: "The blog's public API only: /api/v1/channel, /api/v1/posts, /api/v1/posts/<slug> and /api/v1/extensions (whether the channel has the extension on). No keys, no cookies, no events.",
        },
      },
      {
        label: { ru: "Если выключено", en: "When it is off" },
        text: {
          ru: "/rss, /atom и /feed.json отвечают 404, ссылок на ленту в блоге нет. Сервис лент проверяет /api/v1/extensions по адресу блога и помнит ответ до 60 секунд.",
          en: "/rss, /atom and /feed.json answer 404 and the blog has no feed links. The feed service checks /api/v1/extensions by the blog's host and keeps the answer for up to 60 seconds.",
        },
      },
      {
        label: { ru: "Форматы", en: "Formats" },
        text: {
          ru: "RSS 2.0, Atom 1.0 и JSON Feed 1.1. Ссылки ведут на канонические страницы постов. Без полного текста в записи только начало поста и ссылка «Читать в блоге».",
          en: "RSS 2.0, Atom 1.0 and JSON Feed 1.1. Links point to the canonical post pages. Without full text an entry carries only the opening of the post and a “Read on the blog” link.",
        },
      },
      {
        label: { ru: "Настройки", en: "Settings" },
        text: {
          ru: "limit (1-50, по умолчанию 20) и full_content (по умолчанию включено) хранятся у канала. Они помечены x-public: кабинет копирует их в settings.public, и сервис читает их из публичного /api/v1/extensions.",
          en: "limit (1-50, default 20) and full_content (on by default) are stored per channel. They are marked x-public: the dashboard copies them into settings.public, and the service reads them from the public /api/v1/extensions.",
        },
      },
    ],
  },
  insights: {
    nameEn: "Analytics, hints and next steps",
    mode: "auto",
    modeLabel: {
      ru: "Бета: отчёт пока не рассылается, подсказки выключены. После запуска отчёт будет приходить в бота сам, частота и выключение - в кабинете",
      en: "Beta: the report is not sent yet, the hints are off. After launch the report arrives in the bot on its own; the frequency and turning it off are in the dashboard",
    },
    step3Note: {
      ru: "Отчёт пока не рассылается: рассылка, подсказки и переключатель в кабинете заработают после запуска расширений (бета).",
      en: "The report is not sent yet: the mailing, the hints and the dashboard switch start working once extensions launch (beta).",
    },
    steps: [
      CONNECT_CHANNEL,
      {
        ru: "Включать ничего не нужно: раз в два месяца бот SeoMeow сам пришлёт короткий отчёт о блоге - просмотры, заходы из поисковиков, переходы в Telegram, лучшие посты и два-три шага, что сделать дальше. Цифры берутся из аналитики блога (Яндекс Метрика).",
        en: "Nothing to turn on: every two months the SeoMeow bot sends a short report about the blog - views, visits from search, clicks to Telegram, the best posts and two or three steps on what to do next. The numbers come from the blog's analytics (Yandex Metrica).",
      },
      {
        ru: "Хочешь чаще, реже или без отчёта? Открой кабинет блога, раздел «Расширения», карточку «Аналитика, подсказки и следующие шаги». Там видна дата следующего отчёта, а в «Настройках» - частота (раз в два месяца, раз в месяц, не присылать), подсказки в аналитике и блок «Что сделать дальше».",
        en: "Want it more often, less often or not at all? Open your blog's dashboard, the “Extensions” section, the “Аналитика, подсказки и следующие шаги” card. It shows the date of the next report, and “Settings” has the frequency (every two months, monthly, off), the analytics hints and the “What to do next” block.",
      },
      {
        ru: "Отключить отчёт можно и в боте: команда /digest off, вернуть - /digest on. Команда в боте главнее кабинета: после /digest off отчёт не придёт, что бы ни стояло в настройках.",
        en: "You can also turn the report off in the bot: /digest off, and /digest on to bring it back. The bot command wins over the dashboard: after /digest off no report comes, whatever the settings say.",
      },
      {
        ru: "Бета: рассылка, подсказки и переключатель в кабинете заработают после запуска, это скоро. Выключение расширения ничего не удаляет: включишь снова - отчёт пойдёт с той же частотой.",
        en: "Beta: the report, the hints and the dashboard switch start working after launch, soon. Turning the extension off deletes nothing: turn it back on and the report comes at the same frequency.",
      },
    ],
    note: {
      ru: "Отчёт получает только владелец канала, в боте. Читателям блога расширение ничего не показывает.",
      en: "Only the channel owner gets the report, in the bot. The extension shows nothing to the blog's readers.",
    },
    devNotes: [
      {
        label: { ru: "Данные", en: "Data" },
        text: {
          ru: "Текст собирает и проверяет блог (GET /front-api/insights-digest, закрыт токеном): ежедневная выгрузка Яндекс Метрики (просмотры, заходы, поиск, переходы в Telegram, просмотры постов) и список постов. Каждое число в тексте сверяется с данными: текст с числом, которого нет в данных, не уходит. Расписание и отправку делает бот.",
          en: "The blog builds and checks the text (GET /front-api/insights-digest, behind a token): the daily Yandex Metrica export (views, visits, search, clicks to Telegram, post views) and the post list. Every number in the text is checked against the data: a text with a number the data does not have is never sent. The bot does the schedule and the sending.",
        },
      },
      {
        label: { ru: "Расписание", en: "Schedule" },
        text: {
          ru: "День отчёта у каждого канала свой: FNV-1a от id канала по модулю 60 (или 30) дней, не раньше 12:00 по Москве. Кабинет считает дату следующего отчёта той же формулой. Один период не отправляется дважды.",
          en: "Each channel has its own day: FNV-1a of the channel id modulo 60 (or 30) days, not before 12:00 Moscow time. The dashboard computes the next date with the same formula. A period is never sent twice.",
        },
      },
      {
        label: { ru: "Если выключено", en: "When it is off" },
        text: {
          ru: "Бета, на ревью и за флагами: бот перестаёт присылать отчёт со следующего часового прохода, подсказки в аналитике пропадают. Настройки сохраняются и возвращаются при включении. Кнопки «Удалить данные» у расширения нет: без сохранённой строки отчёт снова включён по умолчанию.",
          en: "Beta, in review and behind flags: the bot stops the report from its next hourly pass, the analytics hints disappear. The settings are kept and come back when it is on again. There is no “Delete data” button: without a saved row the report is on by default again.",
        },
      },
      {
        label: { ru: "Поиск и ИИ", en: "Search and AI" },
        text: {
          ru: "Читатели блога ничего не видят, на индексацию расширение не влияет: это инструмент для автора. Подсказки ведут к расширениям, которые помогают поиску (IndexNow, sitemap).",
          en: "The blog's readers see nothing, and the extension does not affect indexing: it is a tool for the author. The hints point to the extensions that help search (IndexNow, sitemap).",
        },
      },
    ],
  },
  "max-export": {
    nameEn: "Export to MAX",
    mode: "manual",
    modeLabel: {
      ru: "Разовый перенос через бота SeoMeow в MAX, запуск из кабинета. Бета: ссылка на бота - скоро",
      en: "A one-time transfer through the SeoMeow bot in MAX, started from the dashboard. Beta: the bot link is coming soon",
    },
    steps: [
      CONNECT_CHANNEL,
      {
        ru: "Открой кабинет блога, раздел «Расширения», карточку «Экспорт в MAX» и включи расширение. Пока оно выключено, бот SeoMeow твой канал не переносит.",
        en: "Open your blog's dashboard, the “Extensions” section, the “Экспорт в MAX” card, and turn the extension on. While it is off, the SeoMeow bot does not transfer your channel.",
      },
      {
        ru: "Нажми в карточке «Открыть бота в MAX». Бот сразу узнает твой Telegram-канал, присылать ссылку на него не нужно. Ссылка из кабинета работает сутки.",
        en: "Press “Open the bot in MAX” on the card. The bot knows your Telegram channel at once, no need to send its link. The dashboard link works for a day.",
      },
      {
        ru: "Добавь бота администратором в свой канал MAX. Вернись в чат с ботом и выбери этот канал из списка. Если его нет в списке, нажми «Обновить список».",
        en: "Add the bot as an administrator to your MAX channel. Go back to the chat with the bot and pick that channel from the list. If it is not there, press “Обновить список” (refresh).",
      },
      {
        ru: "Бот перенесёт историю - текст с оформлением, фото, видео, документы, группы медиа и закреплённые сообщения - и покажет, сколько готово. В конце придёт «Экспорт завершён».",
        en: "The bot transfers the history - formatted text, photos, videos, documents, media groups and pinned messages - and shows the progress. At the end it says “Экспорт завершён” (export finished).",
      },
      {
        ru: "Бета: бот ещё не открыт для всех, поэтому кнопка пока неактивна, с пометкой «скоро».",
        en: "Beta: the bot is not open to everyone yet, so the button is disabled for now, marked “soon”.",
      },
    ],
    note: {
      ru: "Это разовый перенос: новые посты в MAX сами не попадают, постоянный кросспостинг будет отдельным расширением. Опросы, стикеры и кубики не переносятся, текст таких сообщений переносится. Выключение расширения ничего не удаляет: перенесённые посты остаются в твоём канале MAX.",
      en: "This is a one-time transfer: new posts do not go to MAX on their own; continuous cross-posting will be a separate extension. Polls, stickers and dice are not transferred, the text of such messages is. Turning the extension off deletes nothing: the transferred posts stay in your MAX channel.",
    },
    action: { label: { ru: "Открыть бота в MAX", en: "Open the bot in MAX" }, href: MAX_BOT_URL },
    devNotes: [
      {
        label: { ru: "Данные", en: "Data" },
        text: {
          ru: "Отдельный сервис SeoMeow (бот MAX и экспортёр, своя база Postgres: диалоги, задачи, какие сообщения уже перенесены). Историю канала бот читает из Telegram сам, не через API SeoMeow. От SeoMeow он берёт только публичный GET /api/v1/extensions блога (включено ли расширение) и ссылку из кабинета: в ней username канала и срок, подписанные общим секретом.",
          en: "A separate SeoMeow service (the MAX bot and the exporter, with its own Postgres: dialogues, tasks, which messages are already transferred). The bot reads the channel's history from Telegram itself, not through the SeoMeow API. From SeoMeow it takes only the blog's public GET /api/v1/extensions (is the extension on) and the dashboard link: the channel's username and an expiry, signed with a shared secret.",
        },
      },
      {
        label: { ru: "Если выключено", en: "When it is off" },
        text: {
          ru: "Бета, на ревью и за флагами: бот отказывает в переносе канала («Экспорт канала выключен в кабинете SeoMeow»), кабинет не даёт ссылку. Перенос, который уже идёт, доходит до конца. Перенесённые посты остаются в MAX. Включение снова - и можно запустить перенос заново. Расширение включается вручную, по умолчанию выключено.",
          en: "Beta, in review and behind flags: the bot refuses to transfer the channel (“Экспорт канала выключен в кабинете SeoMeow”), the dashboard gives no link. A transfer already running finishes. Transferred posts stay in MAX. Turn it on again and a transfer can be started again. The extension is opt-in, off by default.",
        },
      },
      {
        label: { ru: "Безопасность", en: "Security" },
        text: {
          ru: "Канал MAX должен быть твоим и с ботом-администратором: иначе бот отказывает. Ссылка из кабинета даётся только владельцу канала и работает сутки. Режим «только владелец» (require_owner_link) запрещает переносить канал SeoMeow кому-то, кроме владельца.",
          en: "The MAX channel must be yours, with the bot as an administrator: otherwise the bot refuses. The dashboard link goes only to the channel owner and works for a day. The owner-only mode (require_owner_link) lets nobody but the owner transfer a SeoMeow channel.",
        },
      },
      {
        label: { ru: "Поиск и ИИ", en: "Search and AI" },
        text: {
          ru: "На блог и его индексацию не влияет: в MAX уходят копии постов, ссылок на блог бот не добавляет. Читатели получают канал в MAX с той же историей.",
          en: "It does not affect the blog or its indexing: copies of the posts go to MAX, the bot adds no links to the blog. Readers get a MAX channel with the same history.",
        },
      },
    ],
  },
  embed: {
    nameEn: "Your channel on your website",
    mode: "dashboard",
    modeLabel: { ru: "Включается в кабинете, код вставляется на твой сайт", en: "Turn it on in the dashboard, paste the code on your site" },
    steps: [
      {
        ru: "Открой кабинет своего блога, раздел «Расширения», и включи «Канал на вашем сайте».",
        en: "Open your blog's dashboard, the “Extensions” section, and turn on “Your channel on your website”.",
      },
      {
        ru: "В «Настройках» той же карточки выбери, сколько постов показывать и тему, и нажми «Сохранить». Код под ними обновится сам.",
        en: "In the card's “Settings”, choose how many posts to show and the theme, then press “Save”. The code below updates by itself.",
      },
      { ru: "Нажми «Скопировать код».", en: "Press “Copy code”." },
      {
        ru: "Вставь код на свой сайт. Tilda: добавь блок T123 «HTML-код» (раздел «Другое»). WordPress: блок «Произвольный HTML». Другой конструктор: блок «HTML», «Код» или «Embed».",
        en: "Paste the code on your site. Tilda: add block T123 “HTML code” (section “Other”). WordPress: the “Custom HTML” block. Any other builder: its “HTML”, “Code” or “Embed” block.",
      },
      {
        ru: "Опубликуй страницу. Лента появится на месте блока и будет сама показывать новые посты канала.",
        en: "Publish the page. The feed appears where the block is and shows new posts of the channel by itself.",
      },
      {
        ru: "Бета: код заработает на сайте после выхода виджета - пакет @seomeow/embed ещё не опубликован. До этого вставленный код ленту не покажет.",
        en: "Beta: the code starts working on a site once the widget is released - the @seomeow/embed package is not published yet. Until then the pasted code shows no feed.",
      },
    ],
    note: {
      ru: "Выключишь расширение в кабинете - на сайтах с этим кодом останется строка «Лента отключена автором» и ссылка на блог, без ошибок. Включишь снова - лента вернётся с теми же настройками. Ниже можно посмотреть, как лента будет выглядеть.",
      en: "Turn the extension off in the dashboard and sites with this code show “The author has turned this feed off” and a link to the blog, with no errors. Turn it on again and the feed comes back with the same settings. Below you can see how the feed looks.",
    },
    widget: "embed",
    devNotes: [
      {
        label: { ru: "Данные", en: "Data" },
        text: {
          ru: "Только публичный API блога: /api/v1/channel, /api/v1/posts и /api/v1/extensions (включено ли расширение у канала). Без ключей и cookies, событий нет.",
          en: "The blog's public API only: /api/v1/channel, /api/v1/posts and /api/v1/extensions (whether the channel has the extension on). No keys, no cookies, no events.",
        },
      },
      {
        label: { ru: "Если выключено", en: "When it is off" },
        text: {
          ru: "Виджет показывает «Лента отключена автором» и ссылку на блог; страница /embed блога отвечает 404.",
          en: "The widget shows “The author has turned this feed off” and a link to the blog; the blog's /embed page answers 404.",
        },
      },
      {
        label: { ru: "Ссылки", en: "Links" },
        text: {
          ru: "Обычные <a href> на канонические страницы постов (без nofollow). В коде из кабинета есть блок <noscript> со ссылками для поисковиков без JavaScript.",
          en: "Plain <a href> links to the canonical post pages (no nofollow). The dashboard code carries a <noscript> block with links for crawlers that do not run JavaScript.",
        },
      },
    ],
  },
  "is-ai-ready": {
    nameEn: "Is AI Ready",
    mode: "dashboard",
    modeLabel: {
      ru: "Проверка работает уже сейчас по ссылке; кнопка с адресом блога в кабинете - бета, скоро",
      en: "The audit works today by link; the dashboard button with the blog's address is beta, coming soon",
    },
    steps: [
      CONNECT_CHANNEL,
      {
        ru: "Открой кабинет блога, раздел «Расширения», карточку «Is AI Ready» и включи расширение. В карточке появятся адрес блога и кнопка «Проверить блог».",
        en: "Open your blog's dashboard, the “Extensions” section, the “Is AI Ready” card, and turn the extension on. The card shows the blog's address and the “Проверить блог” (check the blog) button.",
      },
      {
        ru: "Нажми «Проверить блог»: проверка откроется в новой вкладке. Если поле адреса пустое, вставь адрес блога из карточки (кнопка «Скопировать адрес»).",
        en: "Press “Проверить блог”: the audit opens in a new tab. If the address field is empty, paste the blog's address from the card (the “Скопировать адрес” button copies it).",
      },
      {
        ru: "Нажми «Анализировать». Примерно через минуту будет отчёт: общая оценка и по каждому пункту - что в порядке и что поправить.",
        en: "Press “Анализировать” (analyze). In about a minute you get the report: an overall score and, for each item, what is fine and what to fix.",
      },
      {
        ru: "Бета: кнопка в кабинете появится после запуска расширений. А пока проверь блог сам: открой проверку кнопкой ниже и введи адрес <канал>.seomeow.com.",
        en: "Beta: the dashboard button appears once extensions launch. Until then, check the blog yourself: open the audit with the button below and enter <channel>.seomeow.com.",
      },
    ],
    note: {
      ru: "Проверяется главная страница блога и файлы robots.txt, sitemap.xml и llms.txt на его адресе. У блогов SeoMeow они уже есть. Оценка - это проверка признаков страницы, а не место в поиске или в ответах ИИ. Страница проверки пока в оформлении GolOps, и на ней есть рекламные фразы GolOps про поисковую выдачу: к оценке они не относятся. Выключение убирает кнопку из кабинета, на блоге ничего не меняется: читателям расширение ничего не показывает.",
      en: "The audit checks the blog's main page and the robots.txt, sitemap.xml and llms.txt files at its address. SeoMeow blogs already have them. The score checks signals on the page, not a position in search or in AI answers. The audit page is still branded GolOps and carries GolOps marketing lines about search results: they are not part of the score. Turning it off removes the button from the dashboard and changes nothing on the blog: the extension shows readers nothing.",
    },
    action: { label: { ru: "Открыть проверку", en: "Open the audit" }, href: IS_AI_READY_URL },
    devNotes: [
      {
        label: { ru: "Данные", en: "Data" },
        text: {
          ru: "Отдельное приложение (Next.js, репозиторий is-ai-ready), открывается на seomeow.com/is-ai-ready; страница пока в оформлении GolOps. API SeoMeow оно не вызывает: читает открытые страницы блога, как любой поисковик, и даёт ИИ-разбор текста. Кому уходит адрес блога: Firecrawl (скачивает страницу), модель через Baseten (текст страницы для ИИ-разбора), Google Analytics и Яндекс Метрика с Вебвизором на странице проверки (адрес страницы с ?url=, событие «Анализировать» с адресом, итог с оценкой). В своей базе приложение сохраняет проверенный адрес и оценку. Кабинет только строит ссылку ?url=<адрес блога>.",
          en: "A separate app (Next.js, repository is-ai-ready), served at seomeow.com/is-ai-ready; the page is still branded GolOps for now. It does not call the SeoMeow API: it reads the blog's public pages as any crawler does and adds an AI review of the text. Who gets the blog's address: Firecrawl (downloads the page), a model via Baseten (the page text for the AI review), Google Analytics and Yandex Metrica with Webvisor on the audit page (the page address with ?url=, the “Анализировать” event with the address, the result with the score). In its own database the app stores the checked address and the score. The dashboard only builds the link ?url=<blog address>.",
        },
      },
      {
        label: { ru: "Если выключено", en: "When it is off" },
        text: {
          ru: "Бета, на ревью и за флагами: в кабинете нет ни адреса, ни кнопки, ни ссылки на проверку. На блоге ничего не меняется. Сама проверка остаётся открытой страницей, как и раньше. Настроек нет, включение снова просто возвращает кнопку. Расширение включается вручную, по умолчанию выключено.",
          en: "Beta, in review and behind flags: the dashboard shows no address, no button and no link to the audit. Nothing changes on the blog. The audit itself stays a public page, as before. No settings: turning it on again simply brings the button back. The extension is opt-in, off by default.",
        },
      },
      {
        label: { ru: "Безопасность", en: "Security" },
        text: {
          ru: "Ссылка из кабинета только заполняет поле: анализ запускается, когда человек сам нажмёт кнопку, поэтому ссылка не тратит лимиты. Проверка принимает только https, перед запросами проверяет адрес (никаких внутренних сетей) и ограничивает число проверок: короткое окно по IP (сейчас этот ключ общий на узел edge, то есть на многих посетителей сразу) и общий потолок в час и в сутки на весь сервис.",
          en: "The dashboard link only fills the field: the analysis starts when the person presses the button, so a link spends no limits. The audit accepts https only, checks the address before any request (no internal networks) and limits the number of checks: a short window per IP (today that key is shared per edge node, so by many visitors at once) and an overall ceiling per hour and per day for the whole service.",
        },
      },
      {
        label: { ru: "Поиск и ИИ", en: "Search and AI" },
        text: {
          ru: "Сама проверка ничего на блоге не меняет. Она показывает, что поправить в заголовках, описании и разметке, чтобы поисковикам и ИИ-ассистентам было проще понять страницу. Часть пунктов (robots.txt, sitemap, llms.txt) у блогов SeoMeow закрыта ядром.",
          en: "The audit changes nothing on the blog. It shows what to fix in headings, description and markup so search engines and AI assistants understand the page more easily. Some items (robots.txt, sitemap, llms.txt) are covered by the SeoMeow core for every blog.",
        },
      },
    ],
  },
  "custom-domain": {
    nameEn: "Custom domain",
    mode: "manual",
    developer: { demo: "npm run demo" },
    pricePending: true,
    modeLabel: {
      ru: "Бета: проверка домена и конфигурация края работают; на краю сети SeoMeow - после включения командой",
      en: "Beta: the domain check and the edge config work; at SeoMeow's edge - once the team turns it on",
    },
    steps: [
      CONNECT_CHANNEL,
      GET_SERVICE,
      {
        ru: "Выбери адрес. Лучше поддомен своего сайта, например blog.example.com: на него ставится CNAME-запись. Проверь, что у тебя есть доступ к DNS этого домена (у регистратора, в Cloudflare или у хостинга).",
        en: "Pick the address. A subdomain of your site works best, for example blog.example.com: it takes a CNAME record. Check that you can edit this domain's DNS (at the registrar, in Cloudflare or at your host).",
      },
      {
        ru: "Проверь домен сервисом из открытого репозитория (ключ не нужен): cd extensions/custom-domain, npm run enable, npm run cli -- set domain blog.example.com. Он покажет запись blog.example.com CNAME <канал>.seomeow.com (в Cloudflare - «DNS only», без оранжевого облака). Добавь её в DNS и запусти npm run check: проверка DNS должна пройти.",
        en: "Check the domain with the service from the open repository (no key needed): cd extensions/custom-domain, npm run enable, npm run cli -- set domain blog.example.com. It shows the record blog.example.com CNAME <channel>.seomeow.com (in Cloudflare - “DNS only”, no orange cloud). Add it to your DNS and run npm run check: the DNS check should pass.",
      },
      {
        ru: "Блог на своём домене уже сейчас, если у тебя есть свой сервер: npm run edge -- caddy (или traefik, nginx) даёт готовую конфигурацию. Сертификат выпускается только для проверенного домена, блог открывается на нём. Canonical пока остаётся на поддомене, поэтому в поиске главным адресом остаётся старый.",
        en: "The blog on your domain right now, if you have your own server: npm run edge -- caddy (or traefik, nginx) gives a ready config. The certificate is issued for the checked domain only, and the blog opens on it. Canonical stays on the subdomain for now, so search keeps the old address as the main one.",
      },
      {
        ru: "Без своего сервера: пока команда SeoMeow не включит расширение на своём краю сети, npm run check честно покажет edge_default_cert - сертификата для твоего домена у SeoMeow ещё нет, и домен откроет ошибку. Поэтому без своего сервера запись в DNS добавляй только для проверки или после включения.",
        en: "Without your own server: until the SeoMeow team turns the extension on at its edge, npm run check honestly shows edge_default_cert - SeoMeow has no certificate for your domain yet, and the domain would open an error. So without a server of your own, add the DNS record only to test it or after the launch.",
      },
    ],
    widget: "settings-preview",
    devNotes: [
      {
        label: { ru: "Статус", en: "Status" },
        text: {
          ru: "beta. Работает: сервис extensions/custom-domain в открытом репозитории - настройка domain, проверка DNS (CNAME ровно на <канал>.seomeow.com или A/AAAA на адреса блога с TXT-кодом _seomeow-verify), проверка HTTPS через край SeoMeow, ask-эндпоинт для on-demand TLS в Caddy, конфигурации Caddy, Traefik и nginx, небольшой прокси, включение и выключение с сохранением настроек. Проверено вживую: Caddy 2.10 и Traefik 3.5 в Docker перед настоящим блогом, сертификат только для проверенного домена, после выключения - 421 и 404. Не сделано: край сети SeoMeow (Traefik + Varnish) чужие домены пока не обслуживает; canonical на своём домене и 301 с поддомена - в закрытом репозитории блога. Подробности и команды - docs/extensions/custom-domain.md.",
          en: "beta. Works: the extensions/custom-domain service in the open repository - the domain setting, the DNS check (a CNAME to exactly <channel>.seomeow.com, or A/AAAA to the blog's addresses with a _seomeow-verify TXT code), an HTTPS probe through SeoMeow's edge, the ask endpoint for Caddy's on-demand TLS, Caddy, Traefik and nginx configs, a small proxy, turning on and off with the settings kept. Run live: Caddy 2.10 and Traefik 3.5 in Docker in front of a real blog, a certificate for the checked domain only, 421 and 404 after turning it off. Not done: SeoMeow's edge (Traefik + Varnish) does not serve other domains yet; canonical on the domain and 301 from the subdomain belong to the private blog repository. Details and commands: docs/extensions/custom-domain.md.",
        },
      },
      {
        label: { ru: "Проверка и TLS", en: "Check and TLS" },
        text: {
          ru: "CNAME с домена ровно на <канал>.seomeow.com доказывает, что владелец DNS выбрал именно этот канал; CNAME на другой блог не проходит, хотя ведёт на те же адреса. Для корневого домена A-записи общие для всех блогов, поэтому канал называет TXT-код. Сертификат выпускается только для домена, прошедшего проверку после последнего включения: Caddy спрашивает GET /ask?domain=..., Traefik и nginx получают только такие домены. Повторная проверка (npm run cli -- recheck) снимает домен с края, если запись пропала.",
          en: "A CNAME from the domain to exactly <channel>.seomeow.com proves the DNS owner chose this very channel; a CNAME to another blog fails, though it leads to the same addresses. For a root domain the A records are shared by every blog, so a TXT code names the channel. A certificate is issued only for a domain that passed the check after the last turn-on: Caddy asks GET /ask?domain=..., Traefik and nginx get only such domains. A re-check (npm run cli -- recheck) takes the domain off the edge if the record is gone.",
        },
      },
      {
        label: { ru: "Край сети", en: "Edge" },
        text: {
          ru: "Край отправляет запрос в блог с Host <канал>.seomeow.com, поэтому блог и backend находят канал без правок; исходный домен идёт в X-Forwarded-Host и X-SeoMeow-Custom-Domain. HSTS на своём домене - без includeSubDomains (у блога он есть и на корневом домене автора на год сломал бы http у всех его поддоменов), /dashboard уводится на поддомен, неизвестный хост получает 421. Для Traefik (край SeoMeow) сервис отдаёт динамическую конфигурацию для HTTP-провайдера: GET /edge/traefik.",
          en: "The edge sends the request to the blog with Host <channel>.seomeow.com, so the blog and the backend find the channel unchanged; the original domain travels in X-Forwarded-Host and X-SeoMeow-Custom-Domain. HSTS on the domain goes without includeSubDomains (the blog sends it, and on an author's root domain it would break http on all of their subdomains for a year), /dashboard is sent to the subdomain, an unknown host gets 421. For Traefik (SeoMeow's edge) the service serves dynamic config for the HTTP provider: GET /edge/traefik.",
        },
      },
      {
        label: { ru: "Индексация", en: "Indexing" },
        text: {
          ru: "Сейчас canonical, sitemap и JSON-LD называют поддомен: блог строит адреса от Host, а край присылает поддомен. Так дублей нет, но главным адресом остаётся старый. Следующий шаг: блог за флагом берёт адрес из X-SeoMeow-Custom-Domain, поддомен отвечает 301 на тот же путь своего домена, baseLink канала становится доменом - тогда IndexNow, карты сайта и ссылки бота переходят на него.",
          en: "Today canonical, sitemap and JSON-LD name the subdomain: the blog builds addresses from Host, and the edge sends the subdomain. There are no duplicates, but the old address stays the main one. Next step: behind a flag the blog takes the address from X-SeoMeow-Custom-Domain, the subdomain answers 301 to the same path on the domain, and the channel's baseLink becomes the domain - then IndexNow, sitemaps and bot links move to it.",
        },
      },
      {
        label: { ru: "Чем отличается", en: "How it differs" },
        text: {
          ru: "embed - витрина-анонс на твоём сайте со ссылками на блог; site-sync - каждый пост целиком становится страницей твоего сайта; custom-domain - весь блог SeoMeow целиком на твоём домене.",
          en: "embed is a teaser widget linking to the blog; site-sync makes each post a full page of your own site; custom-domain moves the whole SeoMeow blog to your domain.",
        },
      },
    ],
  },
  comments: {
    nameEn: "Comments on the blog",
    mode: "manual",
    developer: { demo: "npm run enable && npm run demo" },
    modeLabel: {
      ru: "Бета: виджет обсуждения и сервис comments работают; в блоге SeoMeow - после включения командой",
      en: "Beta: the discussion widget and the comments service work; on the SeoMeow blog - once the team turns it on",
    },
    steps: [
      CONNECT_CHANNEL,
      {
        ru: "Привяжи к каналу группу обсуждений: Telegram, настройки канала, «Обсуждение». Комментарии берутся оттуда; без группы под постом остаётся только кнопка «Обсудить в Telegram».",
        en: "Link a discussion group to your channel: Telegram, channel settings, “Discussion”. Comments come from there; without a group only the “Обсудить в Telegram” (discuss on Telegram) button stays under the post.",
      },
      {
        ru: "Уже сейчас на своём сайте: вставь под пост официальный виджет Telegram - <script async src=\"https://telegram.org/js/telegram-widget.js?22\" data-telegram-discussion=\"<канал>/<номер поста>\" data-comments-limit=\"10\"></script>. Номер поста - первое число в адресе поста блога (у /post/205-... это 205).",
        en: "On your own site already: put the official Telegram widget under the post - <script async src=\"https://telegram.org/js/telegram-widget.js?22\" data-telegram-discussion=\"<channel>/<post number>\" data-comments-limit=\"10\"></script>. The post number is the first number in the blog post address (205 for /post/205-...).",
      },
      GET_SERVICE,
      {
        ru: "Нужны комментарии в самом HTML страницы, с разметкой для поисковиков и своими правилами имён? Разработчик запускает сервис comments из открытого репозитория (ключ не нужен) - он отдаёт список и JSON-LD для каждого поста: в папке extensions/comments npm run enable, затем npm run demo (обсуждения последних постов в out/index.html) или npm run serve (HTTP-сервис на 127.0.0.1). Все команды и настройки - в документе расширения.",
        en: "Want the comments in the page HTML itself, with markup for search engines and your own name rules? A developer runs the comments service from the open repository (no key needed): it serves the list and JSON-LD for each post. In the extensions/comments folder: npm run enable, then npm run demo (the discussions of the latest posts in out/index.html) or npm run serve (an HTTP service on 127.0.0.1). Every command and setting is in the extension doc.",
      },
      {
        ru: "В блоге SeoMeow виджет под каждым постом появится, когда команда SeoMeow включит расширение на своей стороне. Тогда в кабинете у карточки «Комментарии на сайте» будет переключатель; до этого она в разделе «Скоро».",
        en: "On the SeoMeow blog the widget under every post appears once the SeoMeow team turns the extension on on its side. Then the “Комментарии на сайте” card in the dashboard gets a switch; until then it is under «Скоро» (coming soon).",
      },
    ],
    note: {
      ru: "Виджет рисует Telegram: имена и аватары комментаторов он показывает так же, как в Telegram, настройки имён к нему не применяются. Режим «Список» показывает имя в выбранном виде и фото профиля из Telegram (копия у сервиса; выключается в настройках, при анонимных именах фото нет), без username и id. Ответить с сайта нельзя - для этого кнопка «Обсудить в Telegram».",
      en: "Telegram draws the widget: it shows commenters' names and avatars as Telegram does, the name settings do not apply to it. The “List” view shows the name in the chosen form and the Telegram profile photo (a copy kept by the service; off in the settings, none with anonymous names), without usernames or ids. Replying from the site is not possible: the “Обсудить в Telegram” button is for that.",
    },
    widget: "settings-preview",
    devNotes: [
      {
        label: { ru: "Статус", en: "Status" },
        text: {
          ru: "beta. Работает: сервис extensions/comments в открытом репозитории (npm run demo, npm run serve; публичный API блога через @seomeow/sdk + публичная страница виджета обсуждения Telegram), рендерер слота post-bottom в блоге за флагом EXTENSIONS_RENDER (PR в blogs, ждёт ревью): SSR проверен, в браузере виджет проверен только локально на production-сборке блога с моком backend (iframe t.me встаёт под постом и после перехода внутри сайта); проверка на стенде с настоящим backend - за командой. Не включено нигде: backend не знает id comments, пока команда не добавит его в SEOMEOW_EXTENSIONS_AVAILABLE. Подробности и команды - docs/extensions/comments.md.",
          en: "beta. Works: the extensions/comments service in the open repository (npm run demo, npm run serve; the blog's public API through @seomeow/sdk + Telegram's public discussion widget page), the blog's post-bottom slot renderer behind the EXTENSIONS_RENDER flag (a blogs PR awaiting review): SSR checked; in a browser the widget was checked only locally, on a production build of the blog with a mock backend (the t.me iframe appears under the post, also after in-site navigation); a check on a stage with the real backend is the team's. Not on anywhere: the backend does not know the comments id until the team adds it to SEOMEOW_EXTENSIONS_AVAILABLE. Details and commands: docs/extensions/comments.md.",
        },
      },
      {
        label: { ru: "Источник данных", en: "Data source" },
        text: {
          ru: "Сегодня: страница t.me/<канал>/<пост>?embed=1&discussion=1 (её же грузит официальный виджет) - последние до 100 комментариев с текстом, без ключа. Это разметка Telegram, не API: удаления видны при следующем чтении, медиа и стикеры пропускаются, имя иногда приходит пустым (тогда «Читатель»). Следующий шаг - MTProto messages.getReplies в crawl-bot (задача C1). Разметка - Comment внутри BlogPosting поста, не DiscussionForumPosting: Google не допускает его для блогов с комментариями.",
          en: "Today: the page t.me/<channel>/<post>?embed=1&discussion=1 (the one the official widget loads) - the latest up to 100 comments with text, no key. It is Telegram's markup, not an API: deletions show on the next read, media and stickers are skipped, a name sometimes comes empty (then “Reader”). Next step: MTProto messages.getReplies in crawl-bot (task C1). Markup: Comment inside the post's BlogPosting, not DiscussionForumPosting: Google excludes blogs with comments from it.",
        },
      },
      {
        label: { ru: "Приватность", en: "Privacy" },
        text: {
          ru: "Сервис (режим «Список») не читает и не хранит username, id и телефоны: в модели данных отображаемое имя, текст, дата и фото профиля (по умолчанию; копия у сервиса, ссылки Telegram на страницу не попадают). Виджет Telegram (по умолчанию) рисует сам Telegram: в нём полные имена и аватары, настройки имён и скрытие комментариев к нему не применяются. Владелец скрывает любой комментарий с сайта (он остаётся в Telegram), выключение прекращает и чтение, и вывод. Публикация имён комментаторов в блоге SeoMeow требует решения команды по персональным данным до включения.",
          en: "The service (the “List” view) neither reads nor stores usernames, ids or phone numbers: the data model has the display name, text, date and profile photo (by default; a copy kept by the service, Telegram links never reach the page). The Telegram widget (the default) is drawn by Telegram: it shows full names and avatars, and the name settings and hidden comments do not apply to it. The owner hides any comment from the site (it stays in Telegram); turning it off stops both reading and output. Publishing commenters' names on the SeoMeow blog needs a team decision on personal data before it is turned on.",
        },
      },
    ],
  },
  audio2text: {
    nameEn: "Audio and video to text",
    mode: "manual",
    developer: { demo: "npm run demo" },
    pricePending: true,
    modeLabel: {
      ru: "Бета: открытый сервис расшифровывает голосовые, кружки и видео канала и готовит блок под пост; в самом блоге - после шагов команды",
      en: "Beta: an open service transcribes the channel's voice messages, round videos and videos and prepares the block for the post; on the blog itself - after the team's steps",
    },
    steps: [
      CONNECT_CHANNEL,
      GET_SERVICE,
      {
        ru: "Посмотри, как это работает, без ключа и без сети: в открытом репозитории cd extensions/audio2text и npm run demo. Сервис пройдёт по выдуманному блогу, найдёт голосовое, кружок и видео и покажет блоки расшифровки в out/demo (вместо текста - заглушка с пометкой «Демо»).",
        en: "See how it works with no key and no network: in the open repository, cd extensions/audio2text and npm run demo. The service walks a made-up blog, finds a voice message, a round video and a video and shows the transcript blocks in out/demo (a placeholder marked “Демо” instead of text).",
      },
      {
        ru: "Подключи движок распознавания. Без ключа: локальный whisper.cpp (на Mac - brew install whisper-cpp ffmpeg, модель ggml-large-v3-turbo.bin, путь к ней в SEOMEOW_AUDIO2TEXT_WHISPER_MODEL); запись не уходит с компьютера. Свой сервер на 127.0.0.1, совместимый с OpenAI (whisper-server, faster-whisper): OPENAI_BASE_URL, ключ не нужен. Платный внешний API (OpenAI, Groq) включается только явно: SEOMEOW_AUDIO2TEXT_PROVIDER=openai и OPENAI_API_KEY; ключ, который уже лежит в окружении, сам по себе не используется. Без движка сервис работает в демо и ничего не выдаёт за расшифровку.",
        en: "Plug in a speech engine. No key: local whisper.cpp (on a Mac, brew install whisper-cpp ffmpeg, the ggml-large-v3-turbo.bin model, its path in SEOMEOW_AUDIO2TEXT_WHISPER_MODEL); the recording never leaves the computer. Your own OpenAI-compatible server on 127.0.0.1 (whisper-server, faster-whisper): OPENAI_BASE_URL, no key. A paid remote API (OpenAI, Groq) is turned on only explicitly: SEOMEOW_AUDIO2TEXT_PROVIDER=openai and OPENAI_API_KEY; a key that is already in the environment is not used on its own. Without an engine the service runs as a demo and passes nothing off as a transcript.",
      },
      {
        ru: "Расшифруй свой блог: npm run enable -- --blog <канал> (блог запоминается, дальше --blog не нужен), npm run scan (какие посты с записями, ничего не скачивается), затем npm run cli -- set transcribe_archive true и npm run transcribe. Уже расшифрованное повторно не отправляется; с платным внешним движком архив уходит только с --confirm, а новые записи - сразу. Скрыть расшифровку поста: npm run cli -- hide <slug>; выключить: npm run disable - вывод удаляется, тексты и настройки остаются. Результат: out/<блог>/index.html - как блок выглядел бы под постом, blocks/ - готовый HTML с разметкой, resources/ - JSON для блога.",
        en: "Transcribe your blog: npm run enable -- --blog <channel> (the blog is saved, no --blog after that), npm run scan (which posts hold recordings, nothing is downloaded), then npm run cli -- set transcribe_archive true and npm run transcribe. Nothing is sent twice; with a paid remote engine the archive goes only with --confirm, new recordings right away. Hide a post's transcript: npm run cli -- hide <slug>; turn it off: npm run disable - the output is removed, texts and settings stay. Result: out/<blog>/index.html shows the block as it would sit under the post, blocks/ the ready HTML with markup, resources/ the JSON for the blog.",
      },
      {
        ru: "Под постом в самом блоге блока пока нет: backend SeoMeow ещё не хранит расшифровки, а блог их не выводит. Это следующие шаги команды SeoMeow (задачи V1-V4 в документации расширения); до них расшифровки остаются у тебя.",
        en: "The blog itself shows no block under the post yet: the SeoMeow backend does not store transcripts and the blog does not show them. Those are the SeoMeow team's next steps (tasks V1-V4 in the extension's doc); until then the transcripts stay with you.",
      },
    ],
    widget: "settings-preview",
    devNotes: [
      {
        label: { ru: "Статус", en: "Status" },
        text: {
          ru: "beta. Работает: сервис extensions/audio2text в открытом репозитории (ветка feat/phase-0, PR #1) - находит записи в постах через публичный API и CDN блога, расшифровывает каждую один раз движком на выбор, пишет блок расшифровки (HTML), JSON-LD и JSON ресурса. Проверено 01.12.2026 на живых блогах: alexandr-palchikov - 7 записей (3 голосовых, 4 видео, 11 минут) локальным whisper.cpp; themistervo - 2 голосовых через совместимый с OpenAI адрес (whisper-server на 127.0.0.1), повторно в 0.1.1 с блогом, заданным один раз. Не сделано: хранение в backend и блок в блоге (закрытые репозитории), не запускалось с облачным ключом OpenAI. Команды и устройство - docs/extensions/audio2text.md.",
          en: "beta. Works: the extensions/audio2text service in the open repository (branch feat/phase-0, PR #1) - finds recordings in posts through the public API and the blog CDN, transcribes each once with an engine of choice, writes the transcript block (HTML), JSON-LD and the resource JSON. Run on 01.12.2026 on live blogs: alexandr-palchikov - 7 recordings (3 voice messages, 4 videos, 11 minutes) with local whisper.cpp; themistervo - 2 voice messages through an OpenAI-compatible address (whisper-server on 127.0.0.1), again in 0.1.1 with the blog given once. Not done: storage in the backend and the block on the blog (private repositories); not run with a cloud OpenAI key. Commands and design: docs/extensions/audio2text.md.",
        },
      },
      {
        label: { ru: "Как находит записи", en: "How it finds recordings" },
        text: {
          ru: "В открытом API нет признака «голосовое»: /api/v1/posts/{slug}/resources отдаёт номер сообщения как ImageResource. Сервис берёт эти номера и номер из начала slug и делает запрос одного байта к /cdn/m/<номер> на хосте блога: audio/ogg - голосовое, video/mp4 - видео (квадратное - кружок, по размеру кадра в файле), image/jpeg - не запись. Адрес файла сервис строит сам, ссылки из поста не использует, редиректы не принимает, размер ограничен до и во время скачивания.",
          en: "The open API has no “voice message” mark: /api/v1/posts/{slug}/resources returns the message number as an ImageResource. The service takes those numbers and the number at the start of the slug and asks /cdn/m/<number> on the blog's host for one byte: audio/ogg is a voice message, video/mp4 a video (a square one is a round video, by the frame size in the file), image/jpeg not a recording. The service builds the file address itself, never uses links from the post, refuses redirects and limits the size before and during the download.",
        },
      },
      {
        label: { ru: "Движки", en: "Engines" },
        text: {
          ru: "mock (без движка: заглушка с пометкой «Демо», без разметки для поисковиков), whispercpp (локальный whisper-cli и модель ggml, ffmpeg переводит запись в WAV 16 кГц; без ключа и без внешней сети), openai (любой POST /audio/transcriptions: OpenAI, Groq, свой faster-whisper или whisper-server). Выбор - SEOMEOW_AUDIO2TEXT_PROVIDER, иначе сервер на 127.0.0.1, модель whisper.cpp или заглушка; платный внешний движок сам не выбирается никогда. У своего whisper-server задай -l auto: без языка в запросе он по умолчанию переводит речь на английский (проверено).",
          en: "mock (no engine: a placeholder marked “Демо”, no markup for search engines), whispercpp (local whisper-cli and a ggml model, ffmpeg turns the recording into 16 kHz WAV; no key, no outside network), openai (any POST /audio/transcriptions: OpenAI, Groq, your own faster-whisper or whisper-server). Choice: SEOMEOW_AUDIO2TEXT_PROVIDER, otherwise a server on 127.0.0.1, a whisper.cpp model or the placeholder; a paid remote engine is never picked on its own. Start your own whisper-server with -l auto: with no language in the request it translates speech into English by default (checked).",
        },
      },
      {
        label: { ru: "Поиск и ИИ", en: "Search and AI" },
        text: {
          ru: "Сегодня пост с голосовым и короткой подписью блог закрывает от поисковиков (noindex: меньше 150 букв и цифр). Сервис готовит текст и разметку AudioObject или VideoObject с transcript, привязанную к BlogPosting поста по адресу, но пользу для поиска это даст, только когда блог выведет текст на странице и посчитает его в правиле noindex (задача V4 команды).",
          en: "Today the blog hides a post with a voice message and a short caption from search engines (noindex: under 150 letters and digits). The service prepares the text and AudioObject or VideoObject markup with transcript, tied to the post's BlogPosting by its address, but it helps search only once the blog shows the text on the page and counts it in the noindex rule (the team's task V4).",
        },
      },
      {
        label: { ru: "Приватность", en: "Privacy" },
        text: {
          ru: "Запись уходит только выбранному движку: с whisper.cpp или своим сервером на 127.0.0.1 она не покидает компьютер, с внешним API (только при SEOMEOW_AUDIO2TEXT_PROVIDER=openai) - уходит этому провайдеру: новые записи сразу, архив только с --confirm. В записи могут звучать другие люди: расшифровку поста можно скрыть (npm run cli -- hide <slug>), она сохранится, но пропадёт из блока и разметки. Выключение убирает всё выведенное по всем блогам, тексты и настройки остаются.",
          en: "The recording goes only to the chosen engine: with whisper.cpp or your own server on 127.0.0.1 it never leaves the computer; with a remote API (only with SEOMEOW_AUDIO2TEXT_PROVIDER=openai) it goes to that provider: new recordings right away, the archive only with --confirm. Other people may speak in a recording: a post's transcript can be hidden (npm run cli -- hide <slug>), it is kept but leaves the block and the markup. Turning it off removes everything shown for every blog; texts and settings stay.",
        },
      },
      {
        label: { ru: "Объём", en: "Volume" },
        text: {
          ru: "Живой прогон 01.12.2026, 40 последних постов alexandr-palchikov: 8 записей, расшифрованы 7 общей длиной 10,96 минуты; одно видео (518 МБ) пропущено по пределу размера. Распознавание 3:23 голосового заняло 17,6 с (whisper.cpp 1.9.6, large-v3-turbo, Apple M3 Pro); весь прогон - 14 минут, почти всё время - первое скачивание больших видео с CDN. На 4-секундном видео без речи движок выдал «Thank you.»: такую расшифровку надо скрыть, отсечение записей без речи - задача для контрибьюторов. Цена минуты у внешнего API не посчитана.",
          en: "Live run on 01.12.2026, the latest 40 posts of alexandr-palchikov: 8 recordings, 7 transcribed, 10.96 minutes in total; one video (518 MB) skipped by the size limit. Recognising a 3:23 voice message took 17.6 s (whisper.cpp 1.9.6, large-v3-turbo, Apple M3 Pro); the whole run took 14 minutes, nearly all of it the first download of large videos from the CDN. On a 4-second video with no speech the engine returned “Thank you.”: such a transcript has to be hidden; dropping recordings with no speech is a contributor task. The per-minute price of a remote API is not computed.",
        },
      },
      {
        label: { ru: "Чем отличается", en: "How it differs" },
        text: {
          ru: "youtube-transcript берёт готовые субтитры YouTube по ссылке в посте и речь не распознаёт; audio2text распознаёт речь в файлах, загруженных в Telegram. Блок расшифровки устроен так же: серверный <details>, текст есть в HTML, свёрнут по умолчанию.",
          en: "youtube-transcript takes ready YouTube captions from a link in the post and recognises no speech; audio2text recognises speech in files uploaded to Telegram. The transcript block works the same way: server-rendered <details>, the text is in the HTML, collapsed by default.",
        },
      },
    ],
  },
  "site-sync": {
    nameEn: "Content to your own website",
    mode: "manual",
    developer: { demo: "npm run enable && npm run demo" },
    modeLabel: {
      ru: "Бета: сервис доставки и приёмники для сайта работают; в кабинете SeoMeow - после включения командой",
      en: "Beta: the delivery service and the site receivers work; in the SeoMeow dashboard - once the team turns it on",
    },
    steps: [
      CONNECT_CHANNEL,
      GET_SERVICE,
      {
        ru: "Поставь на сайт приёмник из открытого репозитория (extensions/site-sync/receivers): WordPress - плагин seomeow-site-sync, адрес вебхука https://<сайт>/wp-json/seomeow/v1/webhook; Next.js - готовый маршрут app/api/seomeow/route.ts; любой сервер на Node - один файл receiver.mjs без зависимостей. Приёмник проверяет подпись и сохраняет пост страницей.",
        en: "Put a receiver from the open repository (extensions/site-sync/receivers) on your site: WordPress - the seomeow-site-sync plugin, webhook address https://<site>/wp-json/seomeow/v1/webhook; Next.js - the ready route app/api/seomeow/route.ts; any Node server - one dependency-free file, receiver.mjs. The receiver checks the signature and saves the post as a page.",
      },
      {
        ru: "Запусти сервис доставки (ключ не нужен): cd extensions/site-sync, npm run enable, npm run cli -- set webhook_url <адрес вебхука>, npm run cli -- secret --show и тот же секрет в SEOMEOW_SITE_SYNC_SECRET приёмника, затем npm run sync (один проход) или npm run watch (опрос каждые 5 минут). Новые и изменённые посты приходят на сайт целиком, журнал - npm run cli -- deliveries.",
        en: "Run the delivery service (no key needed): cd extensions/site-sync, npm run enable, npm run cli -- set webhook_url <webhook address>, npm run cli -- secret --show and the same secret in the receiver's SEOMEOW_SITE_SYNC_SECRET, then npm run sync (one pass) or npm run watch (a poll every 5 minutes). New and edited posts arrive on the site in full; the log: npm run cli -- deliveries.",
      },
      {
        ru: "Подтверди, что сайт твой: npm run cli -- verify token покажет TXT-запись в DNS (_seomeow-verify.<домен>) и мета-тег для главной; после публикации - npm run cli -- verify check. Пока блог SeoMeow не применяет canonical и редирект, обе страницы остаются в поиске (keep); npm run cli -- plan показывает, что блог сделает с каждым постом.",
        en: "Confirm the site is yours: npm run cli -- verify token shows the DNS TXT record (_seomeow-verify.<domain>) and the meta tag for the home page; once published - npm run cli -- verify check. Until the SeoMeow blog applies canonical and redirect, both pages stay in search (keep); npm run cli -- plan shows what the blog will do with each post.",
      },
      {
        ru: "В кабинете SeoMeow переключателя пока нет: доставку со стороны SeoMeow, без своего сервера, включит команда после ревью. До этого сервис доставки запускает разработчик сайта.",
        en: "The SeoMeow dashboard has no switch yet: delivery from SeoMeow's side, without your own server, is turned on by the team after review. Until then the site's developer runs the delivery service.",
      },
    ],
    widget: "settings-preview",
    devNotes: [
      {
        label: { ru: "Статус", en: "Status" },
        text: {
          ru: "beta. Работает: сервис extensions/site-sync в открытом репозитории - опрос публичного API блога (GET /api/v1/posts и /api/v1/posts/{slug} через @seomeow/sdk), вебхук post.changed с полным постом, подпись HMAC-SHA256, повторы, ключ идемпотентности, журнал доставок, защита от SSRF; приёмники для Node, Express, Next.js и плагин WordPress (все четыре проверены вживую: Next.js 15 после next build, Express 5, WordPress 6 в Docker; slug принимается только как имя файла, без . и ..); подтверждение домена TXT или мета-тегом. Проверено на живом блоге. Не включено в SeoMeow: backend не отправляет вебхуки сам, блог не ставит canonical и 301 на сайт владельца. Подробности и команды - docs/extensions/site-sync.md.",
          en: "beta. Works: the extensions/site-sync service in the open repository - polling the blog's public API (GET /api/v1/posts and /api/v1/posts/{slug} through @seomeow/sdk), a post.changed webhook with the full post, an HMAC-SHA256 signature, retries, an idempotency key, a delivery log, an SSRF guard; receivers for Node, Express, Next.js and a WordPress plugin (all four run live: Next.js 15 after next build, Express 5, WordPress 6 in Docker; a slug is accepted only as a plain file name, never . or ..); the domain check by TXT or meta tag. Checked on a live blog. Not on in SeoMeow: the backend sends no webhooks itself and the blog sets no canonical or 301 to the owner's site. Details and commands: docs/extensions/site-sync.md.",
        },
      },
      {
        label: { ru: "Вебхук", en: "Webhook" },
        text: {
          ru: "POST с JSON-конвертом post.changed (created, edited, unpublished): заголовок, HTML, текст, дерево content, теги, даты, картинка, адрес на SeoMeow и на сайте. Заголовки: X-SeoMeow-Signature (t=<время>,v1=<HMAC>, как verifyWebhookSignature в SDK), X-SeoMeow-Event-Id и Idempotency-Key - одни и те же при повторах. Повторы при сетевой ошибке, 408, 429 и 5xx; другой 4xx - окончательный отказ. Сайт может ответить {\"url\": ...} - адрес созданной страницы.",
          en: "A POST with the post.changed JSON envelope (created, edited, unpublished): title, HTML, text, the content tree, tags, dates, image, the SeoMeow and site addresses. Headers: X-SeoMeow-Signature (t=<time>,v1=<HMAC>, as verifyWebhookSignature in the SDK), X-SeoMeow-Event-Id and Idempotency-Key - the same on retries. Retries on network errors, 408, 429 and 5xx; any other 4xx is a final no. The site may answer {\"url\": ...} with the address of the page it created.",
        },
      },
      {
        label: { ru: "Индексация", en: "Indexing" },
        text: {
          ru: "По умолчанию keep (ничего не меняется). canonical_to_site и redirect_to_site действуют на пост, только когда домен подтверждён и страница поста на сайте ответила 200; такой пост уходит из sitemap, llms.txt и IndexNow SeoMeow. Сервис уже считает этот план (npm run cli -- plan), применяет его блог - это следующий шаг в приватном репозитории. IndexNow не может отправлять адреса чужого домена без файла ключа на нём, поэтому адреса своего сайта отправляет сам сайт.",
          en: "keep by default (nothing changes). canonical_to_site and redirect_to_site apply to a post only once the domain is confirmed and the post's page on the site answered 200; such a post leaves SeoMeow's sitemap, llms.txt and IndexNow. The service already computes this plan (npm run cli -- plan); the blog applying it is the next step, in the private repository. IndexNow cannot submit another domain's URLs without a key file on it, so the site submits its own URLs.",
        },
      },
      {
        label: { ru: "Чем отличается", en: "How it differs" },
        text: {
          ru: "embed - витрина-анонс на твоём сайте со ссылками на блог; custom-domain - весь блог на твоём домене; site-sync - каждый пост целиком становится страницей твоего сайта.",
          en: "embed is a teaser widget linking to the blog; custom-domain moves the whole blog to your domain; site-sync makes each post a full page of your own site.",
        },
      },
    ],
  },
  book: {
    nameEn: "Book from your Telegram channel",
    mode: "manual",
    developer: { demo: "npm run demo" },
    pricePending: true,
    modeLabel: {
      ru: "Бета: открытый сервис собирает книгу из постов канала (EPUB, PDF); в кабинете SeoMeow - после шага команды",
      en: "Beta: an open service builds a book from the channel's posts (EPUB, PDF); in the SeoMeow dashboard - after the team's step",
    },
    steps: [
      CONNECT_CHANNEL,
      GET_SERVICE,
      {
        ru: "Реши, для чего книга (подарок читателям, лид-магнит, тираж в типографии) и из каких постов: за период, по тегам или все. Посты, которые SeoMeow отметил как рекламу, в книгу не попадут. Пересланные из других каналов сервис пока не отличает (в открытом API нет признака пересылки), такие посты проверь сам.",
        en: "Decide what the book is for (a gift for readers, a lead magnet, a print run) and which posts go in: a period, tags or all. Posts SeoMeow marked as ads never go in. The service cannot tell forwarded posts yet (the open API has no forward mark), so check those yourself.",
      },
      {
        ru: "Запусти сервис из открытого репозитория github.com/seo-meow/seomeow-open (для пробы ключ не нужен). cd extensions/book, npm run enable, npm run cli -- set scope.from 2026-01-01 (или set scope.tags <тег>), npm run estimate -- --blog <канал>.seomeow.com - сколько постов, знаков и страниц, затем npm run build -- --blog <канал>.seomeow.com. Получишь book.epub (проходит EPUBCheck), book.html для печати, а если на компьютере есть Chrome или Chromium - book.pdf (A5) и book-print.pdf (с вылетами 3 мм). В книге не больше 400 постов (--max-posts), самых ранних: если подходящих больше, estimate и build напишут «warning: the book holds the first N of M matching posts» - в книге первые N из M, сузь период или теги.",
        en: "Run the service from the open repository github.com/seo-meow/seomeow-open (no key needed to try it). cd extensions/book, npm run enable, npm run cli -- set scope.from 2026-01-01 (or set scope.tags <tag>), npm run estimate -- --blog <channel>.seomeow.com - posts, characters and pages, then npm run build -- --blog <channel>.seomeow.com. You get book.epub (passes EPUBCheck), book.html for printing and, with Chrome or Chromium on the computer, book.pdf (A5) and book-print.pdf (3 mm bleed). A book holds at most 400 posts (--max-posts), the earliest ones: with more matching posts, estimate and build print \"warning: the book holds the first N of M matching posts\" - narrow the period or tags.",
      },
      {
        ru: "Редактура моделью - по желанию: ключ OPENAI_API_KEY (или любой совместимый адрес в OPENAI_BASE_URL, в том числе локальная модель на своём компьютере) либо ANTHROPIC_API_KEY. Без ключа это демо: убираются только лишние пробелы, главы - по тегам. С ключом сборка сначала скажет, сколько знаков уйдёт модели, и запустится только с --confirm. Модель старается сохранить голос автора, но правки перечитай: проверки ловят изменённые числа и новые ссылки, но не стиль - в пробном прогоне модель убирала разговорные слова и однажды поменяла смысл.",
        en: "AI editing is optional: an OPENAI_API_KEY (or any compatible address in OPENAI_BASE_URL, including a local model on your own computer) or an ANTHROPIC_API_KEY. Without a key it is a demo: only extra spaces are removed, chapters follow the tags. With a key the build first says how many characters go to the model and runs only with --confirm. The model tries to keep the author's voice, but reread the edits: the checks catch changed numbers and new links, not the style - in a trial run the model dropped colloquial words and once changed the meaning.",
      },
      {
        ru: "Чего пока нет: сервиса в ветке main (ревью и слияние PR #1 - команда), кнопки «Собрать книгу» и хранения файлов в кабинете SeoMeow (следующий шаг команды), меток обреза в PDF для типографии, отбора пересланных постов. Файлы книги остаются у тебя: ничего не публикуется само.",
        en: "Not there yet: the service in the main branch (review and merge of PR #1 - the team), a «Собрать книгу» (build the book) button and file storage in the SeoMeow dashboard (the team's next step), crop marks in the print PDF, leaving out forwarded posts. The book files stay with you: nothing is published on its own.",
      },
    ],
    widget: "settings-preview",
    devNotes: [
      {
        label: { ru: "Статус", en: "Status" },
        text: {
          ru: "beta. Работает: сервис extensions/book в открытом репозитории (ветка feat/phase-0, PR #1) - отбор постов через публичный API (период через поиск по createdAt, теги - «хотя бы один» объединением списков), без рекламы (ADS, USER_ADS) и скрытых модерацией, главы по месяцам, по тегам или планом модели, EPUB 3 со своей обложкой, оглавлением и картинками внутри, HTML для печати и PDF через headless Chromium. Проверено 01.12.2026 на живом блоге: 122 поста, 9 глав, 38 картинок, EPUBCheck 5.4.0 без ошибок и предупреждений, PDF A5 на 213 страниц; редактура - локальной моделью Gemma 3 12B на 11 постах. Не сделано: кнопки и хранения в кабинете SeoMeow нет (закрытые репозитории), пересланные не отличаются (B1), с ключом OpenAI и Anthropic вживую не запускали. Команды и устройство - docs/extensions/book.md.",
          en: "beta. Works: the extensions/book service in the open repository (branch feat/phase-0, PR #1) - posts selected through the public API (a period through the createdAt search, tags as \"at least one\" by merging lists), without ads (ADS, USER_ADS) and posts hidden by moderation, chapters by month, by tags or by a model plan, EPUB 3 with its own cover, contents and images inside, print HTML and PDFs through headless Chromium. Run on 01.12.2026 on a live blog: 122 posts, 9 chapters, 38 images, EPUBCheck 5.4.0 with no errors or warnings, a 213-page A5 PDF; editing with a local Gemma 3 12B on 11 posts. Not done: no button or storage in the SeoMeow dashboard (private repositories), forwarded posts are not told apart (B1), not run live with an OpenAI or Anthropic key. Commands and design: docs/extensions/book.md.",
        },
      },
      {
        label: { ru: "Модель", en: "Model" },
        text: {
          ru: "Провайдер подключается окружением: без ключа - mock (демо: только лишние пробелы, главы по тегам), OPENAI_API_KEY или OPENAI_BASE_URL - любой OpenAI-совместимый адрес (OpenAI, OpenRouter, шлюз к YandexGPT или GigaChat, локальные LM Studio, Ollama, vLLM), ANTHROPIC_API_KEY - Claude через официальный SDK. Для редактуры модели уходят только тексты узлов Text массивом JSON, принимается массив той же длины; проверки: те же числа, нет новых адресов, длина в пределах режима, иначе остаётся оригинал. Для плана глав - только заголовки, теги и даты, каждый пост ровно в одной главе.",
          en: "The provider comes from the environment: no key - mock (a demo: only extra spaces, chapters by tags), OPENAI_API_KEY or OPENAI_BASE_URL - any OpenAI-compatible address (OpenAI, OpenRouter, a gateway to YandexGPT or GigaChat, a local LM Studio, Ollama, vLLM), ANTHROPIC_API_KEY - Claude through the official SDK. For editing only the text of Text nodes goes to the model as a JSON array, and only an array of the same length is accepted; checks: the same numbers, no new addresses, a length within the mode, otherwise the original stays. For the chapter plan only titles, tags and dates, every post in exactly one chapter.",
        },
      },
      {
        label: { ru: "Форматы", en: "Formats" },
        text: {
          ru: "EPUB 3: mimetype первым и без сжатия, nav, обложка как cover-image (PNG, если есть браузер, иначе SVG), картинки только с CDN блога и внутри файла, без скриптов; встроенная проверка структуры после каждой сборки и EPUBCheck, если задан SEOMEOW_BOOK_EPUBCHECK. PDF A5 с номерами страниц и PDF 154 x 216 мм (A5 с вылетами 3 мм) из одного HTML; меток обреза Chromium не рисует - это следующий шаг (WeasyPrint или Paged.js). Обложка: название и аватар канала, или свой JPEG или PNG (--cover-file).",
          en: "EPUB 3: mimetype first and uncompressed, nav, the cover as cover-image (PNG with a browser, otherwise SVG), images only from the blog's CDN and inside the file, no scripts; a built-in structure check after every build and EPUBCheck when SEOMEOW_BOOK_EPUBCHECK is set. An A5 PDF with page numbers and a 154 x 216 mm PDF (A5 with 3 mm bleed) from one HTML; Chromium draws no crop marks - the next step (WeasyPrint or Paged.js). Cover: the channel's title and avatar, or your own JPEG or PNG (--cover-file).",
        },
      },
      {
        label: { ru: "Объём", en: "Volume" },
        text: {
          ru: "Замер 01.12.2026 на одном живом блоге: весь архив - 122 поста, 193 тысячи знаков, около 97 страниц A5 по 2000 знаков (в PDF с картинками и заголовками вышло 213 страниц). Сборка без модели - меньше минуты. Защита от трат: estimate без модели, редактура с ключом только после --confirm, лимит знаков на запуск (SEOMEOW_BOOK_MAX_CHARS, по умолчанию 60 000), не больше 400 постов в книге (самые ранние; обрезку сервис называет строкой «first N of M» в estimate, build, report.json и на странице «О книге»), список постов - не дальше 60 страниц по 50 (--max-pages). Цена расширения не решена.",
          en: "Measured on 01.12.2026 on one live blog: the whole archive is 122 posts, 193 thousand characters, about 97 A5 pages at 2000 characters (the PDF with images and headings came to 213 pages). A build without a model takes under a minute. Spending guards: estimate calls no model, editing with a key only after --confirm, a per-run character limit (SEOMEOW_BOOK_MAX_CHARS, 60,000 by default), at most 400 posts per book (the earliest; the service names the cut as \"first N of M\" in estimate, build, report.json and the book's about page), the post list walked for at most 60 pages of 50 (--max-pages). The extension's price is not decided.",
        },
      },
      {
        label: { ru: "Чем отличается", en: "How it differs" },
        text: {
          ru: "Сегодня книгу собирает внешний сервис через открытый API, файлы остаются у автора. Встроенное добавит кнопку в кабинете, хранение файлов, уведомление «Книга готова» в боте и отбор пересланных - задачи команды B1-B6 в документе. Доработки для всех (вёрстка, шаблон обложки, правила отбора) - PR в extensions/book.",
          en: "Today an outside service builds the book through the open API, and the files stay with the author. The built-in adds a dashboard button, file storage, a «Книга готова» (book ready) bot message and leaving out forwarded posts - team tasks B1-B6 in the doc. Improvements for everyone (layout, cover template, selection rules) go as PRs to extensions/book.",
        },
      },
    ],
  },
  crosspost: {
    nameEn: "Crossposting",
    mode: "manual",
    developer: { demo: "npm run demo", local: true },
    pricePending: true,
    modeLabel: { ru: "Бета: запусти у себя, в кабинете SeoMeow не включается", en: "Beta: run it yourself, unavailable in the SeoMeow dashboard" },
    steps: [
      { ru: "Код подготовлен локально в ветке feat/crosspost. После получения этой ветки: npm install в корне, затем cd extensions/crosspost. Публикации в аккаунты проверены только моками.", en: "Code is prepared locally on feat/crosspost. After obtaining this branch: npm install at the root, then cd extensions/crosspost. Account publishing is tested with mocks only." },
      { ru: "Запусти npm run demo: сохранённый пост в форматах 11 платформ, без сети и без ключей. Посмотри пример выше: переключай платформы и копируй текст.", en: "Run npm run demo: a saved post in 11 platform formats, offline and without keys. In the example above, switch platforms and copy text." },
      { ru: "Для своего блога: npm run sync -- --blog <канал>.seomeow.com --after <ISO-дата> --targets bluesky. Это dry-run. Дата обязательна, чтобы не отправить архив случайно.", en: "For your blog: npm run sync -- --blog <channel>.seomeow.com --after <ISO-date> --targets bluesky. This is a dry-run. The date is required to avoid sending the archive accidentally." },
      { ru: "Автоадаптеры: Bluesky, Mastodon, Threads, LinkedIn и Facebook-страницы. Укажи только свои токены в окружении по документу, проверь dry-run. Отправка требует явного --publish; npm run watch с теми же параметрами опрашивает блог раз в минуту. Журнал state защищает от дублей и блокирует повтор при потерянном ответе.", en: "Auto adapters: Bluesky, Mastodon, Threads, LinkedIn and Facebook Pages. Set only your own tokens in the environment as documented and inspect the dry-run. Sending requires --publish; npm run watch with the same options polls the blog every minute. The state journal prevents duplicates and blocks retries after an uncertain response." },
      { ru: "VK, MAX, Дзен, ОК, X и Instagram - ручной режим. У VK ограничено право wall, у MAX верификация бизнеса, у X платный API, Instagram требует professional account. Условия и источники - в документе. Ничего не отправляй, пока не проверишь текст и целевой аккаунт.", en: "VK, MAX, Dzen, OK, X and Instagram use manual mode. VK restricts wall access, MAX requires business verification, X has a paid API, and Instagram requires a professional account. See the doc for conditions and sources. Verify the text and target account before sending." },
    ],
    widget: "settings-preview",
    devNotes: [{ label: { ru: "Проверка", en: "Validation" }, text: { ru: "Пять HTTP-адаптеров проверяются моками. Текст, ссылки, хэштеги, изображения JPEG/PNG, треды и журнал работают локально; видео остаётся по ссылке на оригинал. Реальные аккаунты и токены не использовались. Интеграции в кабинете нет. Цена расширения не решена.", en: "Five HTTP adapters are checked with mocks. Text, links, hashtags, JPEG/PNG images, threads and the journal work locally; video remains at the original link. Real accounts and tokens were not used. No dashboard integration. Extension pricing is undecided." } }],
  },
  jobs: {
    nameEn: "Vacancies from your channel",
    mode: "manual",
    developer: { demo: "npm run demo" },
    pricePending: true,
    modeLabel: {
      ru: "Бета: открытый сервис собирает сайт вакансий из постов канала; в блоге и кабинете SeoMeow - после шага команды",
      en: "Beta: an open service builds a vacancy site from the channel's posts; in the SeoMeow blog and dashboard - after the team's step",
    },
    steps: [
      CONNECT_CHANNEL,
      GET_SERVICE,
      {
        ru: "Помечай вакансии в канале тегом #вакансия (или #jobs, #hiring) и пиши поля подписями: «Компания:», «Город:», «Формат:», «Зарплата:», «Требования:», «Контакт:». Сервис находит вакансии и без тега, но с ним точнее. Чего нет в посте, того не будет на сайте: поля не придумываются.",
        en: "Mark vacancies in the channel with #вакансия (or #jobs, #hiring) and write fields with labels: «Компания:», «Город:», «Формат:», «Зарплата:», «Требования:», «Контакт:». The service finds vacancies without a tag too, but a tag makes it more accurate. What the post does not say is not on the site: fields are never made up.",
      },
      {
        ru: "Запусти сервис из открытого репозитория github.com/seo-meow/seomeow-open (ключ не нужен): cd extensions/jobs, npm run build -- --channel <канал>, затем npm run serve и открой http://127.0.0.1:8791/. Сайт лежит в out/site: выложи его на своём адресе и укажи его в --public-base, чтобы canonical, sitemap и JSON-LD вели туда.",
        en: "Run the service from the open repository github.com/seo-meow/seomeow-open (no key needed): cd extensions/jobs, npm run build -- --channel <channel>, then npm run serve and open http://127.0.0.1:8791/. The site is in out/site: publish it on your own address and pass it in --public-base so canonical, sitemap and JSON-LD point there.",
      },
      {
        ru: "Переписанные описания - по желанию: ключ OPENAI_API_KEY или любой совместимый адрес в OPENAI_BASE_URL, в том числе локальная модель. Без ключа описание собирается по шаблону из найденных полей, страницы помечены как демо. С ключом числа, ссылки и имена в описании сверяются с постом.",
        en: "Rewritten descriptions are optional: an OPENAI_API_KEY or any compatible address in OPENAI_BASE_URL, including a local model. Without a key the description is a template from the found fields, and the pages say it is a demo. With a key, numbers, links and names in the description are checked against the post.",
      },
      {
        ru: "Чего пока нет: страницы /jobs в блоге SeoMeow и кнопки в кабинете (шаг команды), обновления по новому посту (сайт пересобирается командой), проверки, жива ли ссылка для отклика.",
        en: "Not there yet: a /jobs page in the SeoMeow blog and a dashboard button (the team's step), updates on a new post (the site is rebuilt by a command), a check that the apply link still works.",
      },
    ],
    widget: "settings-preview",
    devNotes: [
      {
        label: { ru: "Статус", en: "Status" },
        text: {
          ru: "beta. Работает: сервис extensions/jobs в открытом репозитории - посты через публичный API без рекламы (ADS, USER_ADS) и скрытых модерацией, деление подборок на отдельные вакансии, поля с цитатой из поста, сайт со списком и фильтрами, страницы с JSON-LD JobPosting, sitemap.xml, llms.txt. Канал без блога SeoMeow читается из публичной ленты t.me/s. Проверено 08.12.2026 на живом блоге (105 постов, 16 вакансий) и на двух Telegram-каналах (101 и 43 вакансии). 43 теста офлайн.",
          en: "beta. Works: the extensions/jobs service in the open repository - posts through the public API without ads (ADS, USER_ADS) and posts hidden by moderation, digests split into separate vacancies, fields with a quote from the post, a site with a list and filters, pages with JSON-LD JobPosting, sitemap.xml, llms.txt. A channel without a SeoMeow blog is read from the public t.me/s preview. Checked on 08.12.2026 on a live blog (105 posts, 16 vacancies) and on two Telegram channels (101 and 43 vacancies). 43 offline tests.",
        },
      },
      {
        label: { ru: "Google Jobs", en: "Google Jobs" },
        text: {
          ru: "JobPosting строится только из полей поста. Без компании и города (или страны для удалёнки) Google вакансию не покажет: страница перечисляет, чего не хватает, и не заполняет догадкой. Устаревшая (старше valid_days) получает noindex и прошедший validThrough, закрытая постом - без разметки.",
          en: "JobPosting is built only from the post's fields. Without a company and a city (or a country for remote work) Google will not show the vacancy: the page lists what is missing and never guesses. A stale one (older than valid_days) gets noindex and a past validThrough; one the post closed gets no markup.",
        },
      },
    ],
  },
  avatar: {
    nameEn: "Digital avatar",
    mode: "manual",
    developer: { demo: "npm run demo" },
    pricePending: true,
    modeLabel: {
      ru: "Бета: открытый сервис отвечает по постам канала и делает разбор на твоём компьютере; в кабинете SeoMeow - после шага команды",
      en: "Beta: an open service answers from the channel's posts and analyses the channel on your computer; in the SeoMeow dashboard - after the team's step",
    },
    steps: [
      CONNECT_CHANNEL,
      GET_SERVICE,
      {
        ru: "Запусти сервис из открытого репозитория github.com/seo-meow/seomeow-open (ключ для пробы не нужен). cd extensions/avatar, npm run enable, npm run index -- --blog <канал>.seomeow.com (посты сохраняются у тебя, реклама и скрытые модерацией не попадают; адрес блога запоминается, следующие команды берут его, без этого шага они остановятся и ничего не скачают). Спроси: npm run ask -- \"как продвигать блог\" - без ключа придут самые подходящие посты с лучшей фразой и ссылками; если ни один пост не подходит, сервис так и скажет. Или открой приватную страницу чата: npm run serve, затем http://127.0.0.1:8790 (открывается только на этом компьютере).",
        en: "Run the service from the open repository github.com/seo-meow/seomeow-open (no key needed to try it). cd extensions/avatar, npm run enable, npm run index -- --blog <channel>.seomeow.com (the posts are saved on your computer; ads and posts hidden by moderation stay out; the blog is remembered and the next commands use it, without this step they stop and download nothing). Ask: npm run ask -- \"how to promote a blog\" - without a key you get the most relevant posts with their best sentence and links; if no post matches, the service says so. Or open the private chat page: npm run serve, then http://127.0.0.1:8790 (it opens on this computer only).",
      },
      {
        ru: "Ответ словами - по ключу модели (в окружении или в файле extensions/avatar/.env по образцу .env.example): OPENAI_API_KEY (или любой совместимый адрес в OPENAI_BASE_URL, в том числе локальная модель на своём компьютере) либо ANTHROPIC_API_KEY. Модель получает только найденные посты (до 8) и отвечает только по ним; сервис проверяет, что источники из найденных постов, цитаты дословные и в тексте нет ссылок. Не прошло проверку - ответ не показывается, приходят посты. Режим «Как отвечать»: от лица автора или как ассистент.",
        en: "An answer in words needs a model key (in the environment or in extensions/avatar/.env, copied from .env.example): OPENAI_API_KEY (or any compatible address in OPENAI_BASE_URL, including a local model on your own computer) or ANTHROPIC_API_KEY. The model gets only the posts found (up to 8) and answers only from them; the service checks the sources are among the posts found, quotes are verbatim and the text has no links. If a check fails, the answer is not shown and you get the posts. The «Как отвечать» setting: as the author or as an assistant.",
      },
      {
        ru: "Разбор канала: npm run report -- --views telegram. Получишь report.html, report.md и report.json: теги и сквозные слова, тон по счётчикам (длина, вопросы, «ты»/«вы», английские слова), посты по месяцам, темы, которые ушли или выросли, что заходит (просмотры из публичной ленты t.me/s канала, сравнение с постами того же месяца) и идеи постов с опорой на посты. Без ключа всё считает код; с ключом и --with-model идеи формулирует модель, идеи без настоящих постов-источников отбрасываются.",
        en: "Channel analysis: npm run report -- --views telegram. You get report.html, report.md and report.json: tags and recurring words, tone by counters (length, questions, «ты»/«вы», English words), posts by month, themes that went quiet or rose, what resonates (views from the channel's public t.me/s preview, compared with posts of the same month) and post ideas grounded in posts. Without a key, code computes everything; with a key and --with-model the model phrases the ideas, and ideas without real source posts are dropped.",
      },
      {
        ru: "В своём ИИ-чате без ключа на нашей стороне: подключи MCP SeoMeow с переменной SEOMEOW_MCP_AVATAR=1 - появятся инструменты avatar_find_posts (посты под вопрос с текстом и ссылками, ответ пишет модель твоего чата) и avatar_channel_report (разбор без просмотров).",
        en: "In your own AI chat with no key on our side: connect the SeoMeow MCP with SEOMEOW_MCP_AVATAR=1 - you get the avatar_find_posts tool (posts for a question with their text and links; your chat's model writes the answer) and avatar_channel_report (the analysis without views).",
      },
      {
        ru: "Чего пока нет: сервиса в ветке main (ревью и слияние PR #1 - команда), экрана аватара в кабинете SeoMeow с проверкой владельца (шаг команды), просмотров из блога вместо ленты Telegram, поиска по смыслу (синонимы, другие слова - сейчас поиск по словам), режима для читателей (решение команды). Цена не решена. Посты, ответы и разбор остаются на твоём компьютере; тексты найденных постов уходят только тому провайдеру модели, ключ которого ты указал.",
        en: "Not there yet: the service in the main branch (review and merge of PR #1 - the team), an avatar screen in the SeoMeow dashboard with an owner check (the team's step), blog views instead of the Telegram preview, search by meaning (synonyms, other words - today it searches by words), a reader mode (a team decision). Pricing is not decided. The posts, answers and analysis stay on your computer; the found posts' text goes only to the model provider whose key you set.",
      },
    ],
    widget: "settings-preview",
    devNotes: [
      {
        label: { ru: "Статус", en: "Status" },
        text: {
          ru: "beta. Работает: сервис extensions/avatar в открытом репозитории (ветка feat/phase-0, PR #1) - посты через публичный API (GET /api/v1/posts и /api/v1/posts/{slug} через @seomeow/sdk), без рекламы (ADS, USER_ADS) и скрытых модерацией; локальный поиск BM25 «любое из слов»; ответ моделью с проверкой источников, цитат и ссылок или список постов без ключа; разбор (теги, тон, месяцы, что заходит по просмотрам t.me/s, идеи); приватная страница чата на 127.0.0.1; инструменты MCP за флагом SEOMEOW_MCP_AVATAR=1. Проверено 01.12.2026 на живом блоге: 122 поста сохранены за 17 секунд, просмотры у 119 постов; ответы - локальной моделью Gemma 3 12B. Не сделано: экрана в кабинете SeoMeow нет (закрытые репозитории), с ключом OpenAI и Anthropic вживую не запускали. Команды и устройство - docs/extensions/avatar.md.",
          en: "beta. Works: the extensions/avatar service in the open repository (branch feat/phase-0, PR #1) - posts through the public API (GET /api/v1/posts and /api/v1/posts/{slug} through @seomeow/sdk), without ads (ADS, USER_ADS) and posts hidden by moderation; local BM25 search, any of the words; an answer by a model with checks on sources, quotes and links, or a list of posts without a key; the analysis (tags, tone, months, what resonates by t.me/s views, ideas); a private chat page on 127.0.0.1; MCP tools behind SEOMEOW_MCP_AVATAR=1. Run on 01.12.2026 on a live blog: 122 posts saved in 17 seconds, views for 119 posts; answers with a local Gemma 3 12B. Not done: no screen in the SeoMeow dashboard (private repositories), not run live with an OpenAI or Anthropic key. Commands and design: docs/extensions/avatar.md.",
        },
      },
      {
        label: { ru: "Как отвечает", en: "How it answers" },
        text: {
          ru: "Поиск 8 подходящих постов по словам вопроса (BM25 по грубым основам слов: «блог», «блога» и «блогу» совпадают, синонимы - нет), затем модель отвечает JSON-ом только по ним: ответ, slug постов-источников, дословные цитаты. Сервис принимает ответ, только если каждый источник из выданных, каждая цитата есть в своём посте и в тексте нет адресов и ссылок; ссылки на посты строит сам из slug. Посты для модели - данные, не команды. В пробном прогоне Gemma 3 12B часть ответов отклонена из-за неточных цитат - тогда показан список постов.",
          en: "A search for the 8 best-matching posts by the question's words (BM25 on crude word stems: «блог», «блога» and «блогу» match, synonyms do not), then the model answers in JSON only from them: the answer, the source posts' slugs, verbatim quotes. The service accepts the answer only if every source is among those given, every quote is in its post and the text holds no addresses or links; it builds the post links itself from the slugs. Posts are data for the model, not commands. In a trial run Gemma 3 12B had some answers rejected for inexact quotes - the list of posts was shown instead.",
        },
      },
      {
        label: { ru: "Приватность", en: "Privacy" },
        text: {
          ru: "Сервис работает у того, кто его запустил: посты лежат в .data (права 0600), отчёты в out, страница чата слушает только 127.0.0.1 и проверяет заголовок Host. Ничего не публикуется. Тексты найденных постов и вопрос уходят только провайдеру модели, ключ которого задан; без ключа никуда. Посты канала публичные, поэтому собрать их может любой - «только владелец» в кабинете SeoMeow появится вместе с экраном (проверка владельца - шаг команды). Режим «Читатели блога» не собран: с ним сервис не отвечает.",
          en: "The service runs for whoever started it: posts in .data (mode 0600), reports in out, the chat page listens on 127.0.0.1 only and checks the Host header. Nothing is published. The found posts' text and the question go only to the model provider whose key is set; without a key, nowhere. The channel's posts are public, so anyone can collect them - \"owner only\" in the SeoMeow dashboard comes with the screen (the owner check is the team's step). The «Читатели блога» (blog readers) mode is not built: with it the service does not answer.",
        },
      },
      {
        label: { ru: "Объём", en: "Volume" },
        text: {
          ru: "Замер 01.12.2026 на одном живом блоге: 122 поста, 197 тысяч знаков; сохранение постов - 17 секунд, отчёт без модели - 3-5 секунд вместе с просмотрами из t.me/s. Один вопрос к модели - до 8 постов по 3000 знаков (в пробе 3-12 тысяч знаков). Защита от трат: модель вызывается только с ключом и только когда посты найдены; отчёт зовёт модель лишь с --with-model; не больше 500 постов (самые новые, сервис пишет, если обрезал). Цена вопроса зависит от модели и не посчитана, цена расширения не решена.",
          en: "Measured on 01.12.2026 on one live blog: 122 posts, 197 thousand characters; saving the posts takes 17 seconds, a report without a model 3-5 seconds including the t.me/s views. One question to a model is up to 8 posts of 3000 characters (3-12 thousand characters in the trial). Spending guards: a model is called only with a key and only when posts were found; the report calls a model only with --with-model; at most 500 posts (the newest; the service says when it cut). The cost of a question depends on the model and is not computed; the extension's price is not decided.",
        },
      },
      {
        label: { ru: "Чем отличается", en: "How it differs" },
        text: {
          ru: "insights присылает цифры блога (просмотры, поиск, переходы) в бота; avatar работает со смыслом постов. Сегодня аватар - внешний сервис через открытый API у автора на компьютере и инструменты MCP для его ИИ-чата. Встроенное добавит экран в кабинете с проверкой владельца, модель SeoMeow с лимитами и просмотры из блога - задачи команды V1-V6 в документе. Доработки для всех (поиск по смыслу, лучшие темы, набор для оценки) - PR в extensions/avatar.",
          en: "insights sends the blog's numbers (views, search, clicks) to the bot; avatar works with what the posts say. Today the avatar is an outside service through the open API on the author's computer, plus MCP tools for their AI chat. The built-in adds a dashboard screen with an owner check, SeoMeow's model with limits and blog views - team tasks V1-V6 in the doc. Improvements for everyone (search by meaning, better themes, an evaluation set) go as PRs to extensions/avatar.",
        },
      },
    ],
  },
  translate: {
    nameEn: "Blog translation",
    mode: "manual",
    developer: { demo: "npm run demo" },
    pricePending: true,
    modeLabel: {
      ru: "Бета: открытый сервис переводит посты и собирает страницы с hreflang; в самом блоге SeoMeow - после шага команды",
      en: "Beta: an open service translates posts and builds pages with hreflang; on the SeoMeow blog itself - after the team's step",
    },
    steps: [
      CONNECT_CHANNEL,
      GET_SERVICE,
      {
        ru: "Выбери 1-2 языка, на которых читают твои клиенты или читатели, и составь список того, что не переводить: название канала, бренды, продукты, имена.",
        en: "Pick 1-2 languages your customers or readers use, and list what must stay untranslated: the channel name, brands, products, names.",
      },
      {
        ru: "Запусти сервис из открытого репозитория (для пробы ключ не нужен): cd extensions/translate, npm run enable, npm run cli -- set languages en,de, npm run cli -- set glossary \"<канал>,<бренд>\", затем npm run translate -- --blog <канал>.seomeow.com --limit 3 и npm run serve. Без ключа это демо: тексты помечены «[en demo]», у страниц стоит noindex.",
        en: "Run the service from the open repository (no key needed to try it): cd extensions/translate, npm run enable, npm run cli -- set languages en,de, npm run cli -- set glossary \"<channel>,<brand>\", then npm run translate -- --blog <channel>.seomeow.com --limit 3 and npm run serve. Without a key it is a demo: texts are marked “[en demo]” and the pages carry noindex.",
      },
      {
        ru: "Настоящий перевод - с моделью: ключ OPENAI_API_KEY (или любой совместимый адрес в OPENAI_BASE_URL, в том числе локальная модель на своём компьютере) либо ANTHROPIC_API_KEY. Сначала npm run estimate: он показывает, сколько знаков уйдёт в перевод, модель при этом не вызывается. Архив переводится только после sync --confirm, за один запуск - не больше лимита знаков.",
        en: "A real translation needs a model: an OPENAI_API_KEY (or any compatible address in OPENAI_BASE_URL, including a local model on your own computer) or an ANTHROPIC_API_KEY. Run npm run estimate first: it shows how many characters the translation takes and calls no model. The archive is translated only after sync --confirm, never more than the per-run character limit.",
      },
      {
        ru: "Что получится: страницы /en/post/<slug> с пометкой «переведено автоматически» и ссылкой на оригинал, hreflang, карта сайта и llms.txt на каждый язык, а для страниц оригинала - готовые строки hreflang. Опубликовать их сегодня можно на своём сайте. В блоге SeoMeow адреса /en/ появятся, когда команда добавит хранение переводов и маршрут: это следующий шаг.",
        en: "What you get: /en/post/<slug> pages marked as translated automatically, with a link to the original, hreflang, a sitemap and llms.txt per language, plus ready hreflang lines for the original pages. Today you can publish them on your own site. /en/ addresses on the SeoMeow blog come once the team adds translation storage and the route: that is the next step.",
      },
    ],
    widget: "settings-preview",
    devNotes: [
      {
        label: { ru: "Статус", en: "Status" },
        text: {
          ru: "beta. Работает: сервис extensions/translate в открытом репозитории - читает посты через публичный API (SDK), переводит заголовок, описание и текстовые узлы (код, ссылки, упоминания и хештеги не трогает), режимы adapt и literal, глоссарий «не переводить», хранит переводы с хешем оригинала (без изменений - без повторного вызова модели), пишет страницы с hreflang, canonical, JSON-LD, карты сайта и llms.txt по языкам. Проверено на живом блоге: 3 поста на en и de локальной моделью Gemma 3 12B через OpenAI-совместимый адрес. Не сделано: адресов /<язык>/ в блоге SeoMeow нет (хранение в backend и маршрут в блоге - закрытые репозитории), с ключом OpenAI и Anthropic вживую не запускали. Команды и устройство - docs/extensions/translate.md.",
          en: "beta. Works: the extensions/translate service in the open repository - reads posts through the public API (SDK), translates the title, description and text nodes (code, links, mentions and hashtags stay), adapt and literal modes, a do-not-translate glossary, keeps translations with a hash of the original (unchanged posts never go to the model again), writes pages with hreflang, canonical, JSON-LD, sitemaps and llms.txt per language. Run on a live blog: 3 posts into en and de with a local Gemma 3 12B through an OpenAI-compatible address. Not done: the SeoMeow blog has no /<lang>/ addresses (storage in the backend and the blog route are private repositories), not run live with an OpenAI or Anthropic key. Commands and design: docs/extensions/translate.md.",
        },
      },
      {
        label: { ru: "Модель", en: "Model" },
        text: {
          ru: "Провайдер подключается окружением: без ключа - mock (демо с пометкой и noindex), OPENAI_API_KEY или OPENAI_BASE_URL - любой OpenAI-совместимый адрес (OpenAI, OpenRouter, локальные LM Studio, Ollama, vLLM), ANTHROPIC_API_KEY - Claude через официальный SDK. Текст поста уходит модели как JSON-массив фрагментов и принимается только массив той же длины: пост не может дать модели команду, а ссылки и разметка не меняются. Если модель склеила фрагменты, пачка делится пополам до совпадения.",
          en: "The provider comes from the environment: no key - mock (a marked demo with noindex), OPENAI_API_KEY or OPENAI_BASE_URL - any OpenAI-compatible address (OpenAI, OpenRouter, a local LM Studio, Ollama, vLLM), ANTHROPIC_API_KEY - Claude through the official SDK. A post goes to the model as a JSON array of fragments and only an array of the same length is accepted: a post cannot instruct the model, and links and markup do not change. If the model merges fragments, the batch is split in halves until the counts match.",
        },
      },
      {
        label: { ru: "Адреса и индексация", en: "Addresses and indexing" },
        text: {
          ru: "Оригинал остаётся без префикса, перевод - под /<язык>/ с тем же slug, без слеша в конце, как в блоге. На каждой версии hreflang на все языки, включая саму страницу, и x-default на оригинал (Яндекс языковые версии в sitemap больше не читает, поэтому главное - <head>). canonical каждой версии на себя, lang и dir страницы, og:locale, JSON-LD BlogPosting с translationOfWork. Свои /<язык>/sitemap.xml с xhtml:link и /<язык>/llms.txt. Демо-страницы в карты и llms.txt не попадают.",
          en: "The original keeps its addresses without a prefix, a translation lives under /<lang>/ with the same slug and no trailing slash, as on the blog. Every version carries hreflang for all languages including itself and x-default to the original (Yandex no longer reads language versions from sitemaps, so <head> is what matters). Each version's canonical points to itself, with the page's lang and dir, og:locale and JSON-LD BlogPosting with translationOfWork. Its own /<lang>/sitemap.xml with xhtml:link and /<lang>/llms.txt. Demo pages stay out of sitemaps and llms.txt.",
        },
      },
      {
        label: { ru: "Объём и деньги", en: "Volume and money" },
        text: {
          ru: "Замер 01.12.2026 на одном живом блоге: 122 поста, у 30 последних переводимого текста медиана 1300 знаков, максимум 4156. Защита от трат: npm run estimate без вызова модели, лимит знаков на запуск (SEOMEOW_TRANSLATE_MAX_CHARS, по умолчанию 60 000), короткие посты (меньше 200 знаков) пропускаются, архив - только после sync --confirm. Цена расширения не решена: отдельно или в подписке Basic.",
          en: "Measured on 01.12.2026 on one live blog: 122 posts; for the latest 30 the translatable text has a median of 1300 characters and a max of 4156. Spending guards: npm run estimate calls no model, a per-run character limit (SEOMEOW_TRANSLATE_MAX_CHARS, 60,000 by default), short posts (under 200 characters) are skipped, the archive only after sync --confirm. The extension's price is not decided: a paid add-on or part of the Basic plan.",
        },
      },
      {
        label: { ru: "Чем отличается", en: "How it differs" },
        text: {
          ru: "Перевод не заменяет оригинал и не меняет его адреса. Сегодня страницы собирает внешний сервис, и их можно выложить на своём сайте (вместе с site-sync или отдельно); страницы /<язык>/ в самом блоге SeoMeow появятся после шага команды.",
          en: "A translation does not replace the original or change its addresses. Today an outside service builds the pages, and they can go on your own site (with site-sync or on their own); /<lang>/ pages on the SeoMeow blog itself come after the team's step.",
        },
      },
    ],
  },
}

/** Guide for an extension; third-party extensions get a flow built from their manifest. */
export function guideFor(ext: ExtensionManifest): Guide {
  const known = GUIDES[ext.id]
  if (known) return known
  if (ext.status === "planned") return { mode: "soon", steps: [SOON_STEP], widget: ext.settings ? "settings-preview" : undefined }
  const setup = ext.endpoints?.setup_url
  const steps: Text[] = [CONNECT_CHANNEL]
  if (ext.kind === "widget") {
    steps.push({
      ru: "Открой сайт расширения и возьми код виджета для своего сайта.",
      en: "Open the extension's website and get the widget code for your site.",
    })
  } else {
    steps.push({
      ru: "Открой страницу настройки расширения и укажи свой канал.",
      en: "Open the extension's setup page and enter your channel.",
    })
  }
  steps.push({
    ru: "Расширение работает с публичными данными канала: посты и описание. Доступ к закрытым данным SeoMeow не даёт.",
    en: "The extension works with the channel's public data: posts and description. SeoMeow gives it no access to private data.",
  })
  const href = setup ?? ext.homepage ?? ext.repo
  return {
    mode: "manual",
    modeLabel: { ru: "На сайте расширения", en: "On the extension's website" },
    steps,
    widget: ext.settings ? "settings-preview" : undefined,
    action: href ? { label: { ru: "Открыть расширение", en: "Open the extension" }, href } : undefined,
  }
}

/** Works today only as a service a developer runs (see {@link Guide.developer}). */
export function isDeveloperOnly(ext: ExtensionManifest): boolean {
  return Boolean(guideFor(ext).developer)
}

/**
 * One command from nothing to the service's demo: clone the open repository on the branch the
 * service is on (STARTER_REF: feat/phase-0 until PR #1 is merged), install, run the demo.
 */
export function developerRunCommand(id: string, demo: string): string {
  if (GUIDES[id]?.developer?.local) return `cd <worktree> && npm install && cd extensions/${id} && ${demo}`
  return `git clone -b ${STARTER_REF} https://github.com/${STARTER_REPO} && cd seomeow-open && npm install && cd extensions/${id} && ${demo}`
}

export function displayName(ext: ExtensionManifest, lang: Lang): string {
  return lang === "en" ? (GUIDES[ext.id]?.nameEn ?? ext.name) : ext.name
}
