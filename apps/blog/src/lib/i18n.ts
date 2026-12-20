export interface SiteMessages {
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
    label: (title: string) => string
    count: (n: number) => string
    loading: string
    error: string
    retry: string
    more: string
  }
  tree: {contents: string; breadcrumbs: string; previous: string; next: string}
  toc: {
    heading: string
    ariaLabel: string
  }
  listing: {
    publishedOn: (date: string) => string
    modifiedOn: (date: string) => string
    readingTime: (label: string) => string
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

type LocaleKey = 'en' | 'zh-Hans' | 'zh-Hant' | 'ja' | 'ko' | 'fr' | 'de' | 'es'

function resolveLocaleKey(lang?: string): LocaleKey {
  const normalized = (lang ?? 'en').trim().toLowerCase()
  if (!normalized || normalized === 'en' || normalized.startsWith('en-')) return 'en'
  if (normalized.startsWith('zh')) {
    if (/(?:^|-)(?:tw|hk|mo|hant)(?:$|-)/.test(normalized)) return 'zh-Hant'
    return 'zh-Hans'
  }
  if (normalized === 'ja' || normalized.startsWith('ja-')) return 'ja'
  if (normalized === 'ko' || normalized.startsWith('ko-')) return 'ko'
  if (normalized === 'fr' || normalized.startsWith('fr-')) return 'fr'
  if (normalized === 'de' || normalized.startsWith('de-')) return 'de'
  if (normalized === 'es' || normalized.startsWith('es-')) return 'es'
  return 'en'
}

const MESSAGES: Record<LocaleKey, SiteMessages> = {
  en: {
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
      label: title => 'Search ' + title,
      count: n => (n === 1 ? '1 result' : n + ' results'),
      loading: 'Searching…',
      error: 'Search unavailable.',
      retry: 'Retry',
      more: 'Show more',
    },
    tree: {contents: 'Contents', breadcrumbs: 'Breadcrumbs', previous: 'Previous', next: 'Next'},
    toc: {
      heading: 'On this page',
      ariaLabel: 'Table of contents',
    },
    listing: {
      publishedOn: date => `Published on ${date}`,
      modifiedOn: date => `Modified on ${date}`,
      readingTime: label => `Reading Time: ${label}`,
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
      label: title => '搜索' + title,
      count: n => n + ' 条结果',
      loading: '正在搜索…',
      error: '搜索暂时不可用。',
      retry: '重试',
      more: '显示更多',
    },
    tree: {contents: '目录', breadcrumbs: '面包屑导航', previous: '上一篇', next: '下一篇'},
    toc: {
      heading: '目录',
      ariaLabel: '文章目录',
    },
    listing: {
      publishedOn: date => `发布于 ${date}`,
      modifiedOn: date => `更新于 ${date}`,
      readingTime: label => `阅读时间：${label}`,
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
      label: title => '搜尋' + title,
      count: n => n + ' 筆結果',
      loading: '搜尋中…',
      error: '搜尋暫時無法使用。',
      retry: '重試',
      more: '顯示更多',
    },
    tree: {contents: '目錄', breadcrumbs: '麵包屑導覽', previous: '上一篇', next: '下一篇'},
    toc: {
      heading: '目錄',
      ariaLabel: '文章目錄',
    },
    listing: {
      publishedOn: date => `發佈於 ${date}`,
      modifiedOn: date => `更新於 ${date}`,
      readingTime: label => `閱讀時間：${label}`,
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
      label: title => '検索 · ' + title,
      count: n => n + ' 件',
      loading: '検索中…',
      error: '検索できません。',
      retry: '再試行',
      more: 'もっと見る',
    },
    tree: {contents: '目次', breadcrumbs: 'パンくずリスト', previous: '前へ', next: '次へ'},
    toc: {
      heading: '目次',
      ariaLabel: '目次',
    },
    listing: {
      publishedOn: date => `公開日: ${date}`,
      modifiedOn: date => `更新日: ${date}`,
      readingTime: label => `読了目安: ${label}`,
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
      label: title => '검색 · ' + title,
      count: n => n + '개 결과',
      loading: '검색 중…',
      error: '검색할 수 없습니다.',
      retry: '다시 시도',
      more: '더 보기',
    },
    tree: {contents: '목차', breadcrumbs: '탐색 경로', previous: '이전', next: '다음'},
    toc: {
      heading: '목차',
      ariaLabel: '목차',
    },
    listing: {
      publishedOn: date => `작성일: ${date}`,
      modifiedOn: date => `수정일: ${date}`,
      readingTime: label => `읽는 시간: ${label}`,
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
      label: title => 'Rechercher dans ' + title,
      count: n => (n === 1 ? '1 résultat' : n + ' résultats'),
      loading: 'Recherche…',
      error: 'Recherche indisponible.',
      retry: 'Réessayer',
      more: 'Afficher plus',
    },
    tree: {contents: 'Sommaire', breadcrumbs: 'Fil d’Ariane', previous: 'Précédent', next: 'Suivant'},
    toc: {
      heading: 'Sur cette page',
      ariaLabel: 'Table des matières',
    },
    listing: {
      publishedOn: date => `Publié le ${date}`,
      modifiedOn: date => `Modifié le ${date}`,
      readingTime: label => `Temps de lecture : ${label}`,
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
      label: title => 'Suche in ' + title,
      count: n => n + ' Treffer',
      loading: 'Suche läuft…',
      error: 'Suche nicht verfügbar.',
      retry: 'Erneut versuchen',
      more: 'Mehr anzeigen',
    },
    tree: {contents: 'Inhalt', breadcrumbs: 'Brotkrumennavigation', previous: 'Zurück', next: 'Weiter'},
    toc: {
      heading: 'Auf dieser Seite',
      ariaLabel: 'Inhaltsverzeichnis',
    },
    listing: {
      publishedOn: date => `Veröffentlicht am ${date}`,
      modifiedOn: date => `Aktualisiert am ${date}`,
      readingTime: label => `Lesezeit: ${label}`,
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
      label: title => 'Buscar en ' + title,
      count: n => (n === 1 ? '1 resultado' : n + ' resultados'),
      loading: 'Buscando…',
      error: 'Búsqueda no disponible.',
      retry: 'Reintentar',
      more: 'Mostrar más',
    },
    tree: {contents: 'Contenido', breadcrumbs: 'Ruta de navegación', previous: 'Anterior', next: 'Siguiente'},
    toc: {
      heading: 'En esta página',
      ariaLabel: 'Tabla de contenidos',
    },
    listing: {
      publishedOn: date => `Publicado el ${date}`,
      modifiedOn: date => `Actualizado el ${date}`,
      readingTime: label => `Tiempo de lectura: ${label}`,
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

export function defaultSectionTitle(name: string, lang?: string): string {
  const messages = getMessages(lang)
  const lower = name.toLowerCase()
  if (lower === 'posts') return messages.nav.posts
  if (lower === 'notes') return messages.nav.notes
  if (lower === 'projects') return messages.nav.projects
  return (name.charAt(0).toUpperCase() + name.slice(1)).replace(/[-_]/g, ' ')
}

function toUtcDate(ymd: string): Date {
  const [y, m, d] = ymd.split('-').map(Number)
  return new Date(Date.UTC(y || 1970, (m || 1) - 1, d || 1))
}

export function formatLocalizedDate(ymd: string, lang?: string): string {
  const locale = resolveLocaleKey(lang) === 'en' ? 'en-US' : lang!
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
  if (resolveLocaleKey(lang) === 'en') {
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
  if (resolveLocaleKey(lang) === 'en') {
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
  if (resolveLocaleKey(lang) === 'en') {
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
  if (resolveLocaleKey(lang) === 'en') return EN_MONTH_SHORT
  try {
    const fmt = new Intl.DateTimeFormat(lang, {month: 'short', timeZone: 'UTC'})
    return Array.from({length: 12}, (_, i) => fmt.format(new Date(Date.UTC(2024, i, 1))))
  } catch {
    return EN_MONTH_SHORT
  }
}

export function getLocalizedWeekdaysShort(lang?: string): [string, string, string] {
  if (resolveLocaleKey(lang) === 'en') return ['Mon', 'Wed', 'Fri']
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
