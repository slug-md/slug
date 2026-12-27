import {isInterfaceLanguage, type InterfaceLanguage} from '@slug/contract'

export const languageNames: Record<InterfaceLanguage, string> = {
  en: 'English',
  'zh-Hans': '简体中文',
  'zh-Hant': '繁體中文',
  ja: '日本語',
  ko: '한국어',
  fr: 'Français',
  de: 'Deutsch',
  es: 'Español',
}

export interface SiteMessages {
  controls: {
    language: string
    articleLanguage: string
    siteDefault: string
    primary: string
    comments: string
    openDiscussion: string
    stars: (n: number, repo: string) => string
    forks: (n: number, repo: string) => string
    theme: {auto: string; light: string; dark: string}
    switchTheme: (current: string, next: string) => string
  }
  nav: {
    home: string
    posts: string
    notes: string
    projects: string
    about: string
    uses: string
  }
  profile: {
    heading: string
    ariaLabel: string
    detailsAriaLabel: string
    license: string
    busy: string
    avatarAlt: (authorName: string) => string
  }
  search: {
    site: string
    close: string
    label: (title: string) => string
    count: (n: number) => string
    loading: string
    error: string
    retry: string
    more: string
    introduction: string
  }
  filters: {
    findProject: string
    all: string
    type: string
    language: string
    sort: string
    tag: string
    year: string
    folder: string
    repositories: string
    forks: string
    pages: string
    external: string
    defaultOrder: string
    updated: string
    name: string
    stars: string
    bestMatch: string
    newest: string
    oldest: string
    title: string
    clear: string
    noMatches: string
  }
  tree: {contents: string; breadcrumbs: string; previous: string; next: string}
  toc: {
    heading: string
    ariaLabel: string
  }
  listing: {
    publishedOn: (date: string) => string
    modifiedOn: (date: string) => string
    readingTime: (minutes: number) => string
    emptyPosts: string
    source: string
    liveDemo: string
  }
  showcase: {
    pinned: string
    popular: string
    publicLabel: string
    forkedFrom: string
  }
  archive: {
    heading: string
    reset: string
    showAllPosts: string
    resetFilter: string
    emptyPosts: string
    noPostsOn: (date: string) => string
    noPostsInYear: (year: number) => string
    noPostsInPeriod: string
    publishedAPost: string
    addedTranslation: string
    translations: (count: number) => string
    postsInYear: (count: number, year: number) => string
    postsInLastYear: (count: number) => string
    cellPostsOn: (count: number, date: string) => string
    earlierIn: (month: string) => string
    filteredToDate: (date: string) => string
    filteredToYear: (year: number, count: number) => string
    showingAll: (count: number) => string
    calendarAriaLabel: string
    yearFilterAriaLabel: string
  }
  notFound: {
    title: string
    heading: string
    body: string
    backHome: string
  }
}

export function resolveLocaleKey(lang?: string): InterfaceLanguage {
  const [language, ...parts] = (lang ?? 'en').trim().toLowerCase().split('-')
  if (language === 'zh') {
    if (parts.includes('hans')) return 'zh-Hans'
    return parts.some(part => ['tw', 'hk', 'mo', 'hant'].includes(part)) ? 'zh-Hant' : 'zh-Hans'
  }
  if (language === 'ja' || language === 'ko' || language === 'fr' || language === 'de' || language === 'es') {
    return language
  }
  return 'en'
}

// Authors can publish in languages that have no interface catalog. Resolve the
// native display name at build time so every browser sees the same labels.
export function articleLanguageName(lang: string): string {
  const locale = new Intl.Locale(lang)
  if (locale.language === 'zh') return languageNames[resolveLocaleKey(lang)]
  if (isInterfaceLanguage(locale.language)) return languageNames[locale.language]
  return new Intl.DisplayNames([lang], {type: 'language'}).of(locale.baseName) ?? lang
}

const MESSAGES: Record<InterfaceLanguage, SiteMessages> = {
  en: {
    controls: {
      language: 'Interface language',
      articleLanguage: 'Article language',
      siteDefault: 'Site default',
      primary: 'Primary',
      comments: 'Comments',
      openDiscussion: 'Open the discussion',
      stars: (n, repo) => `${n} stars on ${repo}`,
      forks: (n, repo) => `${n} forks of ${repo}`,
      theme: {auto: 'Auto', light: 'Light', dark: 'Dark'},
      switchTheme: (current, next) => `Theme: ${current}. Switch to ${next} theme`,
    },
    nav: {
      home: 'Home',
      posts: 'Posts',
      notes: 'Notes',
      projects: 'Projects',
      about: 'About',
      uses: 'Uses',
    },
    profile: {
      heading: 'Profile',
      ariaLabel: 'Author profile',
      detailsAriaLabel: 'Profile details',
      license: 'License',
      busy: 'Busy',
      avatarAlt: name => `${name}'s avatar`,
    },
    search: {
      site: 'Search this site',
      close: 'Close search',
      label: title => 'Search ' + title,
      count: n => (n === 1 ? '1 result' : n + ' results'),
      loading: 'Searching…',
      error: 'Search unavailable.',
      retry: 'Retry',
      more: 'Show more',
      introduction: 'Introduction',
    },
    filters: {
      findProject: 'Find a project…',
      all: 'All',
      type: 'Type',
      language: 'Language',
      sort: 'Sort',
      tag: 'Tags',
      year: 'Year',
      folder: 'Folder',
      repositories: 'Repositories',
      forks: 'Forks',
      pages: 'Pages',
      external: 'External links',
      defaultOrder: 'Default order',
      updated: 'Last updated',
      name: 'Name',
      stars: 'Stars',
      bestMatch: 'Best match',
      newest: 'Newest first',
      oldest: 'Oldest first',
      title: 'Title',
      clear: 'Clear filters',
      noMatches: 'Try a different search or clear your filters.',
    },
    tree: {contents: 'Contents', breadcrumbs: 'Breadcrumbs', previous: 'Previous', next: 'Next'},
    toc: {
      heading: 'On this page',
      ariaLabel: 'Table of contents',
    },
    listing: {
      publishedOn: date => `Published on ${date}`,
      modifiedOn: date => `Modified on ${date}`,
      readingTime: n => (n <= 1 ? 'Reading Time: under 1 minute' : `Reading Time: ${n} min read`),
      emptyPosts: 'No posts published yet.',
      source: 'Source',
      liveDemo: 'Live demo',
    },
    showcase: {
      pinned: 'Pinned',
      popular: 'Popular',
      publicLabel: 'Public',
      forkedFrom: 'Forked from',
    },
    archive: {
      heading: 'Archive',
      reset: 'Reset',
      showAllPosts: 'Show all posts',
      resetFilter: 'Reset filter',
      emptyPosts: 'No posts published yet.',
      noPostsOn: date => `No posts published on ${date}.`,
      noPostsInYear: year => `No posts published in ${year}.`,
      noPostsInPeriod: 'No posts match the selected period.',
      publishedAPost: 'Published a post',
      addedTranslation: 'Added a translation',
      translations: count => `${count} ${count === 1 ? 'translation' : 'translations'}`,
      postsInYear: (count, year) => `${count} ${count === 1 ? 'post' : 'posts'} in ${year}`,
      postsInLastYear: count => `${count} ${count === 1 ? 'post' : 'posts'} in the last year`,
      cellPostsOn: (count, date) =>
        `${count === 0 ? 'No posts' : count === 1 ? '1 post' : `${count} posts`} on ${date}`,
      earlierIn: month => `Earlier in ${month}`,
      filteredToDate: date => `Filtered archive to ${date} and earlier.`,
      filteredToYear: (year, count) => `Filtered archive to year ${year}: ${count} ${count === 1 ? 'post' : 'posts'}.`,
      showingAll: count => `Showing all ${count} ${count === 1 ? 'post' : 'posts'}.`,
      calendarAriaLabel: 'Publishing activity calendar',
      yearFilterAriaLabel: 'Filter archive by year',
    },
    notFound: {
      title: 'Not Found',
      heading: '404 · Page not found',
      body: 'The page you requested does not exist on this blog.',
      backHome: 'Return to homepage',
    },
  },
  'zh-Hans': {
    controls: {
      language: '界面语言',
      articleLanguage: '文章语言',
      siteDefault: '网站默认语言',
      primary: '主导航',
      comments: '评论',
      openDiscussion: '打开讨论',
      stars: (n, repo) => `${repo} 获得 ${n} 个星标`,
      forks: (n, repo) => `${repo} 有 ${n} 个分支`,
      theme: {auto: '自动', light: '浅色', dark: '深色'},
      switchTheme: (current, next) => `主题：${current}。切换到${next}主题`,
    },
    nav: {
      home: '首页',
      posts: '文章',
      notes: '随笔',
      projects: '项目',
      about: '关于',
      uses: '工具',
    },
    profile: {
      heading: '简介',
      ariaLabel: '作者简介',
      detailsAriaLabel: '个人资料',
      license: '许可协议',
      busy: '忙碌',
      avatarAlt: name => `${name} 的头像`,
    },
    search: {
      site: '全站搜索',
      close: '关闭搜索',
      label: title => '搜索' + title,
      count: n => n + ' 条结果',
      loading: '正在搜索…',
      error: '搜索暂时不可用。',
      retry: '重试',
      more: '显示更多',
      introduction: '引言',
    },
    filters: {
      findProject: '查找项目…',
      all: '全部',
      type: '类型',
      language: '语言',
      sort: '排序',
      tag: '标签',
      year: '年份',
      folder: '文件夹',
      repositories: '仓库',
      forks: '复刻',
      pages: '站内页面',
      external: '外部链接',
      defaultOrder: '默认顺序',
      updated: '最近更新',
      name: '名称',
      stars: '星标数',
      bestMatch: '最佳匹配',
      newest: '最新发布',
      oldest: '最早发布',
      title: '标题',
      clear: '清除筛选',
      noMatches: '请尝试其他关键词或清除筛选条件。',
    },
    tree: {contents: '目录', breadcrumbs: '面包屑导航', previous: '上一篇', next: '下一篇'},
    toc: {
      heading: '目录',
      ariaLabel: '文章目录',
    },
    listing: {
      publishedOn: date => `发布于 ${date}`,
      modifiedOn: date => `更新于 ${date}`,
      readingTime: n => (n <= 1 ? '阅读时间：不到 1 分钟' : `阅读时间：${n} 分钟`),
      emptyPosts: '暂未发布文章。',
      source: '源码',
      liveDemo: '在线演示',
    },
    showcase: {
      pinned: '置顶项目',
      popular: '热门仓库',
      publicLabel: '公开',
      forkedFrom: '复刻自',
    },
    archive: {
      heading: '归档',
      reset: '重置',
      showAllPosts: '显示全部文章',
      resetFilter: '重置筛选',
      emptyPosts: '暂未发布文章。',
      noPostsOn: date => `${date} 没有发布文章。`,
      noPostsInYear: year => `${year} 年没有发布文章。`,
      noPostsInPeriod: '所选时间段内没有匹配的文章。',
      publishedAPost: '发布了文章',
      addedTranslation: '添加了译文',
      translations: count => `${count} 篇译文`,
      postsInYear: (count, year) => `${year} 年共 ${count} 篇文章`,
      postsInLastYear: count => `过去一年共 ${count} 篇文章`,
      cellPostsOn: (count, date) => `${date}：${count === 0 ? '无文章' : `${count} 篇文章`}`,
      earlierIn: month => `${month}较早时间`,
      filteredToDate: date => `已筛选 ${date} 及之前的归档。`,
      filteredToYear: (year, count) => `已筛选 ${year} 年归档：共 ${count} 篇文章。`,
      showingAll: count => `正在显示全部 ${count} 篇文章。`,
      calendarAriaLabel: '发布活动日历',
      yearFilterAriaLabel: '按年份筛选归档',
    },
    notFound: {
      title: '未找到页面',
      heading: '404 · 页面不存在',
      body: '你访问的页面不在此博客中。',
      backHome: '返回首页',
    },
  },
  'zh-Hant': {
    controls: {
      language: '介面語言',
      articleLanguage: '文章語言',
      siteDefault: '網站預設語言',
      primary: '主要導覽',
      comments: '留言',
      openDiscussion: '開啟討論',
      stars: (n, repo) => `${repo} 獲得 ${n} 顆星`,
      forks: (n, repo) => `${repo} 有 ${n} 個分支`,
      theme: {auto: '自動', light: '淺色', dark: '深色'},
      switchTheme: (current, next) => `主題：${current}。切換至${next}主題`,
    },
    nav: {
      home: '首頁',
      posts: '文章',
      notes: '筆記',
      projects: '專案',
      about: '關於',
      uses: '工具',
    },
    profile: {
      heading: '簡介',
      ariaLabel: '作者簡介',
      detailsAriaLabel: '個人資料',
      license: '授權條款',
      busy: '忙碌',
      avatarAlt: name => `${name} 的頭像`,
    },
    search: {
      site: '全站搜尋',
      close: '關閉搜尋',
      label: title => '搜尋' + title,
      count: n => n + ' 筆結果',
      loading: '搜尋中…',
      error: '搜尋暫時無法使用。',
      retry: '重試',
      more: '顯示更多',
      introduction: '引言',
    },
    filters: {
      findProject: '尋找專案…',
      all: '全部',
      type: '類型',
      language: '語言',
      sort: '排序',
      tag: '標籤',
      year: '年份',
      folder: '資料夾',
      repositories: '儲存庫',
      forks: '分支專案',
      pages: '站內頁面',
      external: '外部連結',
      defaultOrder: '預設順序',
      updated: '最近更新',
      name: '名稱',
      stars: '星號數',
      bestMatch: '最佳匹配',
      newest: '最新發佈',
      oldest: '最早發佈',
      title: '標題',
      clear: '清除篩選',
      noMatches: '請嘗試其他關鍵字或清除篩選條件。',
    },
    tree: {contents: '目錄', breadcrumbs: '麵包屑導覽', previous: '上一篇', next: '下一篇'},
    toc: {
      heading: '目錄',
      ariaLabel: '文章目錄',
    },
    listing: {
      publishedOn: date => `發佈於 ${date}`,
      modifiedOn: date => `更新於 ${date}`,
      readingTime: n => (n <= 1 ? '閱讀時間：不到 1 分鐘' : `閱讀時間：${n} 分鐘`),
      emptyPosts: '尚未發佈文章。',
      source: '原始碼',
      liveDemo: '線上展示',
    },
    showcase: {
      pinned: '釘選專案',
      popular: '熱門儲存庫',
      publicLabel: '公開',
      forkedFrom: '分支自',
    },
    archive: {
      heading: '封存',
      reset: '重設',
      showAllPosts: '顯示全部文章',
      resetFilter: '重設篩選',
      emptyPosts: '尚未發佈文章。',
      noPostsOn: date => `${date} 沒有發佈文章。`,
      noPostsInYear: year => `${year} 年沒有發佈文章。`,
      noPostsInPeriod: '所選期間內沒有符合的文章。',
      publishedAPost: '發佈了文章',
      addedTranslation: '新增了譯文',
      translations: count => `${count} 篇譯文`,
      postsInYear: (count, year) => `${year} 年共 ${count} 篇文章`,
      postsInLastYear: count => `過去一年共 ${count} 篇文章`,
      cellPostsOn: (count, date) => `${date}：${count === 0 ? '無文章' : `${count} 篇文章`}`,
      earlierIn: month => `${month}較早時間`,
      filteredToDate: date => `已篩選 ${date} 及之前的封存。`,
      filteredToYear: (year, count) => `已篩選 ${year} 年封存：共 ${count} 篇文章。`,
      showingAll: count => `正在顯示全部 ${count} 篇文章。`,
      calendarAriaLabel: '發佈活動日曆',
      yearFilterAriaLabel: '依年份篩選封存',
    },
    notFound: {
      title: '找不到頁面',
      heading: '404 · 找不到頁面',
      body: '你造訪的頁面不在此部落格中。',
      backHome: '返回首頁',
    },
  },
  ja: {
    controls: {
      language: '表示言語',
      articleLanguage: '記事の言語',
      siteDefault: 'サイトの既定の言語',
      primary: 'メインナビゲーション',
      comments: 'コメント',
      openDiscussion: 'ディスカッションを開く',
      stars: (n, repo) => `${repo} のスター ${n} 件`,
      forks: (n, repo) => `${repo} のフォーク ${n} 件`,
      theme: {auto: '自動', light: 'ライト', dark: 'ダーク'},
      switchTheme: (current, next) => `テーマ：${current}。${next}に切り替える`,
    },
    nav: {
      home: 'ホーム',
      posts: '記事',
      notes: 'メモ',
      projects: 'プロジェクト',
      about: 'プロフィール',
      uses: 'ツール',
    },
    profile: {
      heading: 'プロフィール',
      ariaLabel: '著者プロフィール',
      detailsAriaLabel: 'プロフィール詳細',
      license: 'ライセンス',
      busy: '取り込み中',
      avatarAlt: name => `${name} のアバター`,
    },
    search: {
      site: 'サイト内検索',
      close: '検索を閉じる',
      label: title => '検索 · ' + title,
      count: n => n + ' 件',
      loading: '検索中…',
      error: '検索できません。',
      retry: '再試行',
      more: 'もっと見る',
      introduction: 'はじめに',
    },
    filters: {
      findProject: 'プロジェクトを検索…',
      all: 'すべて',
      type: '種類',
      language: '言語',
      sort: '並べ替え',
      tag: 'タグ',
      year: '年',
      folder: 'フォルダー',
      repositories: 'リポジトリ',
      forks: 'フォーク',
      pages: 'サイト内のページ',
      external: '外部リンク',
      defaultOrder: '既定の順序',
      updated: '更新日順',
      name: '名前順',
      stars: 'スター数順',
      bestMatch: '関連度順',
      newest: '新しい順',
      oldest: '古い順',
      title: 'タイトル順',
      clear: '絞り込みを解除',
      noMatches: '別のキーワードを試すか、絞り込みを解除してください。',
    },
    tree: {contents: '目次', breadcrumbs: 'パンくずリスト', previous: '前へ', next: '次へ'},
    toc: {
      heading: '目次',
      ariaLabel: '目次',
    },
    listing: {
      publishedOn: date => `公開日: ${date}`,
      modifiedOn: date => `更新日: ${date}`,
      readingTime: n => (n <= 1 ? '読了目安: 1分未満' : `読了目安: ${n}分`),
      emptyPosts: 'まだ記事が公開されていません。',
      source: 'ソース',
      liveDemo: 'デモ',
    },
    showcase: {
      pinned: 'ピン留め',
      popular: '人気のリポジトリ',
      publicLabel: '公開',
      forkedFrom: 'フォーク元',
    },
    archive: {
      heading: 'アーカイブ',
      reset: 'リセット',
      showAllPosts: 'すべての記事を表示',
      resetFilter: 'フィルターをリセット',
      emptyPosts: 'まだ記事が公開されていません。',
      noPostsOn: date => `${date} に公開された記事はありません。`,
      noPostsInYear: year => `${year} 年に公開された記事はありません。`,
      noPostsInPeriod: '選択した期間に一致する記事はありません。',
      publishedAPost: '記事を公開しました',
      addedTranslation: '翻訳を追加しました',
      translations: count => `翻訳 ${count} 件`,
      postsInYear: (count, year) => `${year} 年の記事: ${count} 件`,
      postsInLastYear: count => `過去 1 年間の記事: ${count} 件`,
      cellPostsOn: (count, date) => `${date}: ${count === 0 ? '記事なし' : `${count} 件の記事`}`,
      earlierIn: month => `${month}（それ以前）`,
      filteredToDate: date => `${date} 以前のアーカイブを表示中。`,
      filteredToYear: (year, count) => `${year} 年のアーカイブを表示中: ${count} 件。`,
      showingAll: count => `全 ${count} 件の記事を表示中。`,
      calendarAriaLabel: '公開アクティビティカレンダー',
      yearFilterAriaLabel: '年ごとにアーカイブを絞り込む',
    },
    notFound: {
      title: 'ページが見つかりません',
      heading: '404 · ページが見つかりません',
      body: 'お探しのページはこのブログに存在しません。',
      backHome: 'ホームへ戻る',
    },
  },
  ko: {
    controls: {
      language: '표시 언어',
      articleLanguage: '글 언어',
      siteDefault: '사이트 기본 언어',
      primary: '기본 탐색',
      comments: '댓글',
      openDiscussion: '토론 열기',
      stars: (n, repo) => `${repo} 스타 ${n}개`,
      forks: (n, repo) => `${repo} 포크 ${n}개`,
      theme: {auto: '자동', light: '라이트', dark: '다크'},
      switchTheme: (current, next) => `테마: ${current}. ${next} 테마로 전환`,
    },
    nav: {
      home: '홈',
      posts: '글',
      notes: '노트',
      projects: '프로젝트',
      about: '소개',
      uses: '도구',
    },
    profile: {
      heading: '프로필',
      ariaLabel: '작성자 프로필',
      detailsAriaLabel: '프로필 정보',
      license: '라이선스',
      busy: '바쁨',
      avatarAlt: name => `${name}의 아바타`,
    },
    search: {
      site: '사이트 전체 검색',
      close: '검색 닫기',
      label: title => '검색 · ' + title,
      count: n => n + '개 결과',
      loading: '검색 중…',
      error: '검색할 수 없습니다.',
      retry: '다시 시도',
      more: '더 보기',
      introduction: '소개',
    },
    filters: {
      findProject: '프로젝트 찾기…',
      all: '전체',
      type: '유형',
      language: '언어',
      sort: '정렬',
      tag: '태그',
      year: '연도',
      folder: '폴더',
      repositories: '저장소',
      forks: '포크',
      pages: '사이트 내 페이지',
      external: '외부 링크',
      defaultOrder: '기본 순서',
      updated: '최근 업데이트순',
      name: '이름순',
      stars: '스타 수순',
      bestMatch: '관련도순',
      newest: '최신순',
      oldest: '오래된 순',
      title: '제목순',
      clear: '필터 지우기',
      noMatches: '다른 검색어를 입력하거나 필터를 지워 보세요.',
    },
    tree: {contents: '목차', breadcrumbs: '탐색 경로', previous: '이전', next: '다음'},
    toc: {
      heading: '목차',
      ariaLabel: '목차',
    },
    listing: {
      publishedOn: date => `작성일: ${date}`,
      modifiedOn: date => `수정일: ${date}`,
      readingTime: n => (n <= 1 ? '읽는 시간: 1분 미만' : `읽는 시간: ${n}분`),
      emptyPosts: '아직 게시된 글이 없습니다.',
      source: '소스',
      liveDemo: '데모',
    },
    showcase: {
      pinned: '고정됨',
      popular: '인기 저장소',
      publicLabel: '공개',
      forkedFrom: '포크 원본',
    },
    archive: {
      heading: '아카이브',
      reset: '초기화',
      showAllPosts: '모든 글 보기',
      resetFilter: '필터 초기화',
      emptyPosts: '아직 게시된 글이 없습니다.',
      noPostsOn: date => `${date}에 게시된 글이 없습니다.`,
      noPostsInYear: year => `${year}년에 게시된 글이 없습니다.`,
      noPostsInPeriod: '선택한 기간에 해당하는 글이 없습니다.',
      publishedAPost: '글을 게시했습니다',
      addedTranslation: '번역을 추가했습니다',
      translations: count => `번역 ${count}개`,
      postsInYear: (count, year) => `${year}년 글 ${count}개`,
      postsInLastYear: count => `지난 1년간 글 ${count}개`,
      cellPostsOn: (count, date) => `${date}: ${count === 0 ? '글 없음' : `글 ${count}개`}`,
      earlierIn: month => `${month} 이전`,
      filteredToDate: date => `${date} 및 이전 아카이브로 필터링됨.`,
      filteredToYear: (year, count) => `${year}년 아카이브로 필터링됨: ${count}개.`,
      showingAll: count => `전체 ${count}개의 글을 표시하는 중.`,
      calendarAriaLabel: '게시 활동 달력',
      yearFilterAriaLabel: '연도별 아카이브 필터',
    },
    notFound: {
      title: '페이지를 찾을 수 없음',
      heading: '404 · 페이지를 찾을 수 없습니다',
      body: '요청하신 페이지가 이 블로그에 존재하지 않습니다.',
      backHome: '홈으로 돌아가기',
    },
  },
  fr: {
    controls: {
      language: 'Langue de l’interface',
      articleLanguage: 'Langue de l’article',
      siteDefault: 'Langue du site',
      primary: 'Navigation principale',
      comments: 'Commentaires',
      openDiscussion: 'Ouvrir la discussion',
      stars: (n, repo) => `${n} étoiles pour ${repo}`,
      forks: (n, repo) => `${n} forks de ${repo}`,
      theme: {auto: 'Automatique', light: 'Clair', dark: 'Sombre'},
      switchTheme: (current, next) => `Thème : ${current}. Passer au thème ${next}`,
    },
    nav: {
      home: 'Accueil',
      posts: 'Articles',
      notes: 'Notes',
      projects: 'Projets',
      about: 'À propos',
      uses: 'Outils',
    },
    profile: {
      heading: 'Profil',
      ariaLabel: "Profil de l'auteur",
      detailsAriaLabel: 'Détails du profil',
      license: 'Licence',
      busy: 'Occupé',
      avatarAlt: name => `Avatar de ${name}`,
    },
    search: {
      site: 'Rechercher sur ce site',
      close: 'Fermer la recherche',
      label: title => 'Rechercher dans ' + title,
      count: n => (n === 1 ? '1 résultat' : n + ' résultats'),
      loading: 'Recherche…',
      error: 'Recherche indisponible.',
      retry: 'Réessayer',
      more: 'Afficher plus',
      introduction: 'Introduction',
    },
    filters: {
      findProject: 'Rechercher un projet…',
      all: 'Tout',
      type: 'Type',
      language: 'Langage',
      sort: 'Trier',
      tag: 'Étiquettes',
      year: 'Année',
      folder: 'Dossier',
      repositories: 'Dépôts',
      forks: 'Forks',
      pages: 'Pages',
      external: 'Liens externes',
      defaultOrder: 'Ordre par défaut',
      updated: 'Dernière mise à jour',
      name: 'Nom',
      stars: 'Étoiles',
      bestMatch: 'Pertinence',
      newest: 'Plus récents',
      oldest: 'Plus anciens',
      title: 'Titre',
      clear: 'Effacer les filtres',
      noMatches: 'Essayez une autre recherche ou effacez les filtres.',
    },
    tree: {contents: 'Sommaire', breadcrumbs: 'Fil d’Ariane', previous: 'Précédent', next: 'Suivant'},
    toc: {
      heading: 'Sur cette page',
      ariaLabel: 'Table des matières',
    },
    listing: {
      publishedOn: date => `Publié le ${date}`,
      modifiedOn: date => `Modifié le ${date}`,
      readingTime: n => (n <= 1 ? 'Temps de lecture : moins d’une minute' : `Temps de lecture : ${n} min`),
      emptyPosts: 'Aucun article publié pour le moment.',
      source: 'Source',
      liveDemo: 'Démo',
    },
    showcase: {
      pinned: 'Épinglés',
      popular: 'Populaires',
      publicLabel: 'Public',
      forkedFrom: 'Forké depuis',
    },
    archive: {
      heading: 'Archives',
      reset: 'Réinitialiser',
      showAllPosts: 'Afficher tous les articles',
      resetFilter: 'Réinitialiser le filtre',
      emptyPosts: 'Aucun article publié pour le moment.',
      noPostsOn: date => `Aucun article publié le ${date}.`,
      noPostsInYear: year => `Aucun article publié en ${year}.`,
      noPostsInPeriod: 'Aucun article pour la période sélectionnée.',
      publishedAPost: 'A publié un article',
      addedTranslation: 'A ajouté une traduction',
      translations: count => `${count} ${count === 1 ? 'traduction' : 'traductions'}`,
      postsInYear: (count, year) => `${count} ${count === 1 ? 'article' : 'articles'} en ${year}`,
      postsInLastYear: count => `${count} ${count === 1 ? 'article' : 'articles'} cette dernière année`,
      cellPostsOn: (count, date) =>
        `${count === 0 ? 'Aucun article' : count === 1 ? '1 article' : `${count} articles`} le ${date}`,
      earlierIn: month => `Plus tôt en ${month}`,
      filteredToDate: date => `Archives filtrées jusqu'au ${date}.`,
      filteredToYear: (year, count) =>
        `Archives filtrées pour ${year} : ${count} ${count === 1 ? 'article' : 'articles'}.`,
      showingAll: count => `Affichage des ${count} ${count === 1 ? 'article' : 'articles'}.`,
      calendarAriaLabel: "Calendrier d'activité de publication",
      yearFilterAriaLabel: 'Filtrer les archives par année',
    },
    notFound: {
      title: 'Page introuvable',
      heading: '404 · Page introuvable',
      body: "La page demandée n'existe pas sur ce blog.",
      backHome: "Retour à l'accueil",
    },
  },
  de: {
    controls: {
      language: 'Sprache der Benutzeroberfläche',
      articleLanguage: 'Artikelsprache',
      siteDefault: 'Standardsprache der Website',
      primary: 'Hauptnavigation',
      comments: 'Kommentare',
      openDiscussion: 'Diskussion öffnen',
      stars: (n, repo) => `${n} Sterne für ${repo}`,
      forks: (n, repo) => `${n} Forks von ${repo}`,
      theme: {auto: 'Automatisch', light: 'Hell', dark: 'Dunkel'},
      switchTheme: (current, next) => `Design: ${current}. Zu ${next} wechseln`,
    },
    nav: {
      home: 'Start',
      posts: 'Beiträge',
      notes: 'Notizen',
      projects: 'Projekte',
      about: 'Über',
      uses: 'Setup',
    },
    profile: {
      heading: 'Profil',
      ariaLabel: 'Autorenprofil',
      detailsAriaLabel: 'Profildetails',
      license: 'Lizenz',
      busy: 'Beschäftigt',
      avatarAlt: name => `Avatar von ${name}`,
    },
    search: {
      site: 'Website durchsuchen',
      close: 'Suche schließen',
      label: title => 'Suche in ' + title,
      count: n => n + ' Treffer',
      loading: 'Suche läuft…',
      error: 'Suche nicht verfügbar.',
      retry: 'Erneut versuchen',
      more: 'Mehr anzeigen',
      introduction: 'Einleitung',
    },
    filters: {
      findProject: 'Projekt suchen…',
      all: 'Alle',
      type: 'Typ',
      language: 'Sprache',
      sort: 'Sortieren',
      tag: 'Schlagwörter',
      year: 'Jahr',
      folder: 'Ordner',
      repositories: 'Repositorys',
      forks: 'Forks',
      pages: 'Seiten',
      external: 'Externe Links',
      defaultOrder: 'Standardreihenfolge',
      updated: 'Zuletzt aktualisiert',
      name: 'Name',
      stars: 'Sterne',
      bestMatch: 'Beste Übereinstimmung',
      newest: 'Neueste zuerst',
      oldest: 'Älteste zuerst',
      title: 'Titel',
      clear: 'Filter löschen',
      noMatches: 'Versuche eine andere Suche oder lösche die Filter.',
    },
    tree: {contents: 'Inhalt', breadcrumbs: 'Brotkrumennavigation', previous: 'Zurück', next: 'Weiter'},
    toc: {
      heading: 'Auf dieser Seite',
      ariaLabel: 'Inhaltsverzeichnis',
    },
    listing: {
      publishedOn: date => `Veröffentlicht am ${date}`,
      modifiedOn: date => `Aktualisiert am ${date}`,
      readingTime: n => (n <= 1 ? 'Lesezeit: unter 1 Minute' : `Lesezeit: ${n} Minuten`),
      emptyPosts: 'Noch keine Beiträge veröffentlicht.',
      source: 'Quellcode',
      liveDemo: 'Demo',
    },
    showcase: {
      pinned: 'Angepinnt',
      popular: 'Beliebt',
      publicLabel: 'Öffentlich',
      forkedFrom: 'Geforkt von',
    },
    archive: {
      heading: 'Archiv',
      reset: 'Zurücksetzen',
      showAllPosts: 'Alle Beiträge anzeigen',
      resetFilter: 'Filter zurücksetzen',
      emptyPosts: 'Noch keine Beiträge veröffentlicht.',
      noPostsOn: date => `Keine Beiträge am ${date} veröffentlicht.`,
      noPostsInYear: year => `Keine Beiträge im Jahr ${year} veröffentlicht.`,
      noPostsInPeriod: 'Keine Beiträge im ausgewählten Zeitraum.',
      publishedAPost: 'Beitrag veröffentlicht',
      addedTranslation: 'Übersetzung hinzugefügt',
      translations: count => `${count} ${count === 1 ? 'Übersetzung' : 'Übersetzungen'}`,
      postsInYear: (count, year) => `${count} ${count === 1 ? 'Beitrag' : 'Beiträge'} in ${year}`,
      postsInLastYear: count => `${count} ${count === 1 ? 'Beitrag' : 'Beiträge'} im letzten Jahr`,
      cellPostsOn: (count, date) =>
        `${count === 0 ? 'Keine Beiträge' : count === 1 ? '1 Beitrag' : `${count} Beiträge`} am ${date}`,
      earlierIn: month => `Früher im ${month}`,
      filteredToDate: date => `Archiv gefiltert bis ${date}.`,
      filteredToYear: (year, count) =>
        `Archiv für ${year} gefiltert: ${count} ${count === 1 ? 'Beitrag' : 'Beiträge'}.`,
      showingAll: count => `Alle ${count} ${count === 1 ? 'Beitrag' : 'Beiträge'} werden angezeigt.`,
      calendarAriaLabel: 'Veröffentlichungsaktivitätskalender',
      yearFilterAriaLabel: 'Archiv nach Jahr filtern',
    },
    notFound: {
      title: 'Nicht gefunden',
      heading: '404 · Seite nicht gefunden',
      body: 'Die angeforderte Seite existiert nicht in diesem Blog.',
      backHome: 'Zur Startseite',
    },
  },
  es: {
    controls: {
      language: 'Idioma de la interfaz',
      articleLanguage: 'Idioma del artículo',
      siteDefault: 'Idioma del sitio',
      primary: 'Navegación principal',
      comments: 'Comentarios',
      openDiscussion: 'Abrir la conversación',
      stars: (n, repo) => `${n} estrellas en ${repo}`,
      forks: (n, repo) => `${n} bifurcaciones de ${repo}`,
      theme: {auto: 'Automático', light: 'Claro', dark: 'Oscuro'},
      switchTheme: (current, next) => `Tema: ${current}. Cambiar a ${next}`,
    },
    nav: {
      home: 'Inicio',
      posts: 'Artículos',
      notes: 'Notas',
      projects: 'Proyectos',
      about: 'Acerca de',
      uses: 'Herramientas',
    },
    profile: {
      heading: 'Perfil',
      ariaLabel: 'Perfil del autor',
      detailsAriaLabel: 'Detalles del perfil',
      license: 'Licencia',
      busy: 'Ocupado',
      avatarAlt: name => `Avatar de ${name}`,
    },
    search: {
      site: 'Buscar en este sitio',
      close: 'Cerrar búsqueda',
      label: title => 'Buscar en ' + title,
      count: n => (n === 1 ? '1 resultado' : n + ' resultados'),
      loading: 'Buscando…',
      error: 'Búsqueda no disponible.',
      retry: 'Reintentar',
      more: 'Mostrar más',
      introduction: 'Introducción',
    },
    filters: {
      findProject: 'Buscar un proyecto…',
      all: 'Todos',
      type: 'Tipo',
      language: 'Lenguaje',
      sort: 'Ordenar',
      tag: 'Etiquetas',
      year: 'Año',
      folder: 'Carpeta',
      repositories: 'Repositorios',
      forks: 'Bifurcaciones',
      pages: 'Páginas',
      external: 'Enlaces externos',
      defaultOrder: 'Orden predeterminado',
      updated: 'Última actualización',
      name: 'Nombre',
      stars: 'Estrellas',
      bestMatch: 'Relevancia',
      newest: 'Más recientes',
      oldest: 'Más antiguos',
      title: 'Título',
      clear: 'Borrar filtros',
      noMatches: 'Prueba otra búsqueda o borra los filtros.',
    },
    tree: {contents: 'Contenido', breadcrumbs: 'Ruta de navegación', previous: 'Anterior', next: 'Siguiente'},
    toc: {
      heading: 'En esta página',
      ariaLabel: 'Tabla de contenidos',
    },
    listing: {
      publishedOn: date => `Publicado el ${date}`,
      modifiedOn: date => `Actualizado el ${date}`,
      readingTime: n => (n <= 1 ? 'Tiempo de lectura: menos de 1 minuto' : `Tiempo de lectura: ${n} minutos`),
      emptyPosts: 'Aún no hay artículos publicados.',
      source: 'Código',
      liveDemo: 'Demo',
    },
    showcase: {
      pinned: 'Fijados',
      popular: 'Populares',
      publicLabel: 'Público',
      forkedFrom: 'Fork de',
    },
    archive: {
      heading: 'Archivo',
      reset: 'Restablecer',
      showAllPosts: 'Mostrar todos los artículos',
      resetFilter: 'Restablecer filtro',
      emptyPosts: 'Aún no hay artículos publicados.',
      noPostsOn: date => `No hay artículos publicados el ${date}.`,
      noPostsInYear: year => `No hay artículos publicados en ${year}.`,
      noPostsInPeriod: 'No hay artículos en el período seleccionado.',
      publishedAPost: 'Publicó un artículo',
      addedTranslation: 'Añadió una traducción',
      translations: count => `${count} ${count === 1 ? 'traducción' : 'traducciones'}`,
      postsInYear: (count, year) => `${count} ${count === 1 ? 'artículo' : 'artículos'} en ${year}`,
      postsInLastYear: count => `${count} ${count === 1 ? 'artículo' : 'artículos'} en el último año`,
      cellPostsOn: (count, date) =>
        `${count === 0 ? 'Sin artículos' : count === 1 ? '1 artículo' : `${count} artículos`} el ${date}`,
      earlierIn: month => `Antes en ${month}`,
      filteredToDate: date => `Archivo filtrado hasta ${date}.`,
      filteredToYear: (year, count) =>
        `Archivo filtrado para ${year}: ${count} ${count === 1 ? 'artículo' : 'artículos'}.`,
      showingAll: count => `Mostrando todos los ${count} ${count === 1 ? 'artículo' : 'artículos'}.`,
      calendarAriaLabel: 'Calendario de actividad de publicaciones',
      yearFilterAriaLabel: 'Filtrar archivo por año',
    },
    notFound: {
      title: 'No encontrado',
      heading: '404 · Página no encontrada',
      body: 'La página solicitada no existe en este blog.',
      backHome: 'Volver al inicio',
    },
  },
}

const EN_MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const EN_MONTH_LONG = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
]
const EN_WEEKDAY_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

export function getMessages(lang?: string): SiteMessages {
  return MESSAGES[resolveLocaleKey(lang)]
}

export function defaultSectionKey(name: string): keyof SiteMessages['nav'] | undefined {
  const lower = name.toLowerCase()
  if (lower === 'posts' || lower === 'notes' || lower === 'projects') return lower
}

export function defaultSectionTitle(name: string, lang?: string): string {
  const key = defaultSectionKey(name)
  if (key) return getMessages(lang).nav[key]
  return (name.charAt(0).toUpperCase() + name.slice(1)).replace(/[-_]/g, ' ')
}

function toUtcDate(ymd: string): Date {
  const [y, m, d] = ymd.split('-').map(Number)
  return new Date(Date.UTC(y || 1970, (m || 1) - 1, d || 1))
}

export function formatLocalizedDate(ymd: string, lang?: string): string {
  const locale = !lang || lang === 'en' ? 'en-US' : lang
  const dt = toUtcDate(ymd)
  try {
    return new Intl.DateTimeFormat(locale, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      timeZone: 'UTC',
    }).format(dt)
  } catch {
    return new Intl.DateTimeFormat('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      timeZone: 'UTC',
    }).format(dt)
  }
}

export function formatLocalizedHumanDate(ymd: string, lang?: string): string {
  const dt = toUtcDate(ymd)
  if (!lang || lang === 'en' || lang === 'en-US') {
    const weekday = EN_WEEKDAY_LONG[dt.getUTCDay()] ?? ''
    const month = EN_MONTH_SHORT[dt.getUTCMonth()] ?? ''
    return `${weekday}, ${month} ${dt.getUTCDate()}, ${dt.getUTCFullYear()}`
  }
  try {
    return new Intl.DateTimeFormat(lang, {
      weekday: 'long',
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      timeZone: 'UTC',
    }).format(dt)
  } catch {
    const weekday = EN_WEEKDAY_LONG[dt.getUTCDay()] ?? ''
    const month = EN_MONTH_SHORT[dt.getUTCMonth()] ?? ''
    return `${weekday}, ${month} ${dt.getUTCDate()}, ${dt.getUTCFullYear()}`
  }
}

export function formatLocalizedShortMonthDay(ymd: string, lang?: string): string {
  const dt = toUtcDate(ymd)
  if (!lang || lang === 'en' || lang === 'en-US') {
    return `${EN_MONTH_SHORT[dt.getUTCMonth()] ?? ''} ${dt.getUTCDate()}`
  }
  try {
    return new Intl.DateTimeFormat(lang, {
      month: 'short',
      day: 'numeric',
      timeZone: 'UTC',
    }).format(dt)
  } catch {
    return `${EN_MONTH_SHORT[dt.getUTCMonth()] ?? ''} ${dt.getUTCDate()}`
  }
}

export function formatLocalizedMonthYear(yearMonth: string, lang?: string): {monthName: string; year: string} {
  const [y, m] = yearMonth.split('-')
  const monthIndex = Math.max(0, Math.min(11, Number(m) - 1))
  if (!lang || lang === 'en' || lang === 'en-US') {
    return {monthName: EN_MONTH_LONG[monthIndex] ?? '', year: y ?? ''}
  }
  const dt = new Date(Date.UTC(Number(y) || 1970, monthIndex, 1))
  try {
    const monthName = new Intl.DateTimeFormat(lang, {month: 'long', timeZone: 'UTC'}).format(dt)
    return {monthName, year: y ?? ''}
  } catch {
    return {monthName: EN_MONTH_LONG[monthIndex] ?? '', year: y ?? ''}
  }
}

export function getLocalizedShortMonths(lang?: string): string[] {
  if (!lang || lang === 'en' || lang === 'en-US') return EN_MONTH_SHORT
  try {
    const fmt = new Intl.DateTimeFormat(lang, {month: 'short', timeZone: 'UTC'})
    return Array.from({length: 12}, (_, i) => fmt.format(new Date(Date.UTC(2024, i, 1))))
  } catch {
    return EN_MONTH_SHORT
  }
}

export function getLocalizedWeekdaysShort(lang?: string): [string, string, string] {
  if (!lang || lang === 'en' || lang === 'en-US') return ['Mon', 'Wed', 'Fri']
  try {
    const fmt = new Intl.DateTimeFormat(lang, {weekday: 'short', timeZone: 'UTC'})
    // 2024-01-01 is Monday, 2024-01-03 is Wednesday, 2024-01-05 is Friday
    return [
      fmt.format(new Date(Date.UTC(2024, 0, 1))),
      fmt.format(new Date(Date.UTC(2024, 0, 3))),
      fmt.format(new Date(Date.UTC(2024, 0, 5))),
    ]
  } catch {
    return ['Mon', 'Wed', 'Fri']
  }
}
