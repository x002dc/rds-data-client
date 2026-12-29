/**
 * 日本語の文言。画面に出す文言はすべてここに置き、同じ形で英語（en.ts）にも足す（足し忘れは型エラーになる）。
 * 値を埋め込む文言は関数にする。並びは、共通のもの、画面の部品ごと、`src/lib`・`src/editor` のロジックごと。
 */

/** プロファイルの名前（空なら既定のプロファイル）。 */
const profileName = (profile: string) => profile || "既定";

export const ja = {
  common: {
    cancel: "キャンセル",
    close: "閉じる",
    save: "保存",
    back: "やめる",
    name: "名前",
    production: "本番",
    loading: "読み込み中…",
    reload: "再読み込み",
    login: "ログイン",
    loggingIn: "ログイン中…",
    noDatabase: "（データベースを指定しない）",
    replaceSql: "今のタブの SQL を、選んだ SQL で置き換えますか？（Ctrl+Z で元に戻せます）",
    replace: "置き換える",
    insertSql: "クリック（Enter）でエディタに入れる（実行はしない）",
    filter: "絞り込み",
    noMatch: "一致するものがありません",
    /** 文を続けて並べるときの、文と文の間。 */
    sentenceGap: "",
  },

  app: {
    noEngine: "接続先の DB エンジンが未設定です。左の一覧の ⋯ →「編集」で選んでください",
    connectionsSaveFailed: "端末の保存領域がいっぱいのため、接続先を保存できませんでした。",
    connectionsSaveFailedHint: "不要なタブを閉じるか履歴を消してから、接続先を「編集」で開いて保存し直してください。",
    tabsSaveFailed: "SQL が大きすぎるため、タブを保存できませんでした。不要なタブを閉じてください",
    favoritesSaveFailed:
      "端末の保存領域が足りず、お気に入りを保存できませんでした。不要なタブを閉じるか、履歴を消してください",
    noTarget: "未選択",
    productionSuffix: "（本番）",
    definitionTitle: (name: string) => `${name}（定義）`,
    connectionRemoved: "接続先が削除されました",
    chooseConnection: "実行先がありません。左の一覧で接続先を右クリックして「新しいタブで開く」を選んでください",
    notLoggedIn: "未ログインです。左のツリーの接続先のアイコンからログインしてください",
    treeWidth: "接続先の一覧の幅",
    treeWidthTitle: "ドラッグ（または ← / → キー）で接続先の一覧の幅を変える",
    editorHeight: "エディタの高さ",
    editorHeightTitle: "ドラッグ（または ↑ / ↓ キー）でエディタの高さを変える",
    toLight: "ライトモードにする",
    toDark: "ダークモードにする",
  },

  tabs: {
    list: "クエリのタブ",
    newTitle: (n: number) => `クエリ ${n}`,
    add: "新しいタブ",
    tooltip: (title: string, target: string) => `${title}\n実行先: ${target}`,
    commitUncertain: "● COMMIT 不明",
    inTransaction: "● トランザクション中",
    running: "実行中",
    closeNamed: (title: string) => `${title} を閉じる`,
    lockedByTransaction: "トランザクション中のタブは閉じられません",
    lockedByRunning: "実行中のタブは閉じられません",
    history: "履歴",
    historyTitle: "SQL の実行履歴（すべてのタブ）を開く",
    favorites: "お気に入り",
    favoritesTitle: "SQL のお気に入りを開く",
  },

  tabMenu: {
    this: "このタブを閉じる",
    others: "他のタブを閉じる",
    right: "右側のタブを閉じる",
    all: "すべて閉じる",
    confirm: (count: number) => `${count} 個のタブを閉じますか？`,
    withSql: (count: number) => `SQL が書いてあるタブが ${count} 個あります。閉じたタブの SQL は元に戻せません。`,
    skipped: (count: number) => `実行中・トランザクション中のタブ（${count} 個）は閉じません。`,
  },

  target: {
    label: "実行先",
    database: "実行先のデータベース",
    locked: "実行中やトランザクション中のタブは、実行先を切り替えられません",
    databasesFailed: (message: string) => `データベースの一覧を取得できませんでした: ${message}`,
    loggedOut: "未ログインのため、この接続先では実行できません。ログインしてください",
    noDatabase: "データベースが選択されていません。実行先のデータベースを選んでください",
  },

  toolbar: {
    run: "実行",
    runTitle: "選択範囲、またはカーソル位置の文を実行します",
    format: "整形",
    formatTitle: (shortcut: string) => `選択範囲、または SQL 全体を整形します（実行はしません）。${shortcut}`,
    formatDisabled: "実行中は整形できません",
    addFavorite: "お気に入りに追加",
    addFavoriteTitle: "お気に入りに追加: 選択範囲、または SQL 全体に名前を付けて登録します",
    discard: "状態を破棄",
    discardTitle: "DB には何もせず、画面のトランザクションの状態だけを破棄します",
    inTransaction: "トランザクション中",
    commitUncertain: "COMMIT の結果が不明です",
    busyRunning: (title: string) => `「${title}」のタブで実行中…`,
    busyUncertain: (title: string) => `「${title}」のタブで COMMIT の結果が不明です`,
    busyTransaction: (title: string) =>
      `「${title}」のタブでトランザクション中（COMMIT か ROLLBACK のあとで実行できます）`,
  },

  run: {
    running: "実行中…",
    noSql: "実行する SQL がありません",
    multiple: "複数の文が含まれています。1 文ずつ選択して実行してください",
    commitFirst: "COMMIT の結果が分かりません。先に COMMIT をもう一度押してください",
    pendingChanges: (count: number) =>
      `結果に保存していない変更が ${count} 件あります。実行すると、その変更は破棄されます。`,
    cancelled: "実行を取り消しました",
    columnsFailed: (message: string) => `テーブルの列を取得できませんでした（${message}）`,
  },

  transaction: {
    started: "トランザクションを開始しました",
    committed: "コミットしました",
    rolledBack: "ロールバックしました",
    rolledBackAfterUncertain: "（前回の COMMIT はコミットされていませんでした）",
    commitGone:
      "トランザクションは既に終了しています。前回の COMMIT でコミット済みか、時間切れで自動ロールバックされたかのどちらかです。変更したデータを SELECT で確認してください。",
    rollbackGone:
      "トランザクションは既に終了しており、ロールバックできませんでした。前回の COMMIT でコミット済みか、時間切れで自動ロールバックされたかのどちらかです。変更したデータを SELECT で確認してください。",
    rollbackFailed: (uncertain: boolean) =>
      "ロールバックできませんでした。もう一度 ROLLBACK するか、「状態を破棄」で画面だけを元に戻せます" +
      (uncertain
        ? "（前回の COMMIT でコミット済みのこともあります）。"
        : "（DB 側は 3 分間操作がなければ自動でロールバックされます）。"),
    discarded: "トランザクションの状態を破棄しました",
    discardedNote: "トランザクションの状態を破棄しました（DB 側は 3 分後に自動でロールバックされます）",
    discardedUncertain: "COMMIT の結果を確かめられないまま、トランザクションの状態を破棄しました。",
    discardedUncertainHint:
      "COMMIT 済みか、時間切れでロールバックされたかは分かりません。変更したデータを SELECT で確かめてください。",
    commitNotProcessedRetried:
      "今回の COMMIT は実行されていないため、前回の COMMIT でコミットされたかどうかはまだ分かりません。原因を解消してから、もう一度 COMMIT を押してください。",
    commitNotProcessed:
      "COMMIT は実行されておらず、まだコミットされていません。トランザクションは続いています（3 分間操作がないと自動でロールバックされます）。原因を解消してから、もう一度 COMMIT を押してください。",
    commitRejected: "COMMIT は拒否され、コミットされていません。トランザクションの変更は破棄されます。",
    commitUncertain:
      "コミットされたかどうか分かりません。もう一度 COMMIT を押してください。まだコミットされていなければ、ここでコミットされます。",
  },

  /** グリッド編集の保存。 */
  saveEdits: {
    targetChanged: "結果を出したときと実行先が変わったため保存できません。もう一度実行してください",
    confirmProduction: "本番環境として設定した接続先のデータを変更します。",
    confirm: "次の SQL を実行して、変更を保存します。",
    confirmInTransaction: "今のトランザクションの中で実行します（COMMIT するまで確定しません）。",
    confirmOwnTransaction: "まとめて 1 つのトランザクションで実行し、途中で失敗したらすべて取り消します。",
    confirmParameters: "表示している値は確認用で、実際には SQL に埋め込まずパラメーターで渡します。",
    confirmExistsCheck:
      "UPDATE の更新件数が 0 のときは、行がまだあるかを主キーで SELECT して確かめます（MySQL は値が変わらなかった行を数えないため）。",
    cancelled: "保存を取り消しました",
    changedWhileConfirming: "確認している間に結果か実行先が変わったため、保存しませんでした",
    saving: "保存中…",
    rowCount: (rows: number, preview: string) => `対象の行が ${rows} 行でした: ${preview}`,
    rowCountHint: "ほかの人が行を変更・削除した可能性があります。もう一度実行して、最新の結果から編集し直してください。",
    transactionGone:
      "トランザクションは既に終了し、その中の変更は取り消されています。もう一度実行して、最新の結果から編集し直してください。",
    notConfirmed: "変更は確定していません。",
    lockedPartial:
      "トランザクションの中で途中まで保存したため、編集できません。ROLLBACK してから、もう一度実行してください",
    partial: (executed: number, uncertain: boolean) =>
      `この保存のうち ${executed} 文はトランザクションの中で実行済み${uncertain ? "（最後の文は、実行されたかどうか分かりません）" : ""}のため、保存していない編集は破棄しました。`,
    rollbackPostgres: "PostgreSQL ではエラーのあとトランザクションが中断されるため、ROLLBACK してください。",
    rollbackMysql:
      "MySQL でも、デッドロックなどのエラーではトランザクション全体が取り消されます。エラーの内容を確かめ、取り消されたか分からなければ ROLLBACK してください。",
    rollback: "ROLLBACK で取り消してください。",
    nothingExecuted: "この保存は何も実行していないため、トランザクションはそのまま続いています。",
    rolledBack: "変更は保存していません（ロールバックしました）。",
    willRollBack: "変更は保存していません（コミットしていないため、DB 側で 3 分後に自動でロールバックされます）。",
    timedOut: "変更は保存されていません（トランザクションが時間切れで終了しました）。",
    lockedUncertain: "保存できたかどうか分からないため、編集できません。もう一度実行して確かめてください",
    uncertain:
      "保存できたかどうか分かりません。保存していない編集は破棄しました。SQL をもう一度実行（Ctrl+Enter）して、変更が反映されているかを確かめてください。" +
      "COMMIT が DB に届いていなければ、最大 3 分は同じ行の保存が待たされることがあります。",
    notSaved: "変更は保存されていません。",
    notSavedWillRollBack:
      "変更は保存されていません（コミットしていないため、DB 側で 3 分後に自動でロールバックされます。それまで同じ行の保存が待たされることがあります）。",
    saved: (count: number, inTransaction: boolean) =>
      `${count} 件の変更を保存しました${inTransaction ? "（COMMIT するまで確定しません）" : ""}`,
    notRefetched: "保存したあとの結果は取り直していません。もう一度実行してください",
    refetchFailed: "保存したあとに結果を取り直せませんでした。もう一度実行してください",
    refetchFailedNote: (saved: string) => `${saved}。結果を取り直せなかったため、表示は保存する前のものです。`,
  },

  login: {
    title: "AWS にログイン",
    description: (profile: string) =>
      `プロファイル「${profileName(profile)}」で AWS にログインします。ブラウザが開くので、画面の案内に従ってログインしてください。`,
    waiting: "ブラウザでログインしてください…",
    waitingHint: "ブラウザを閉じてしまったときは「中止」を押して、もう一度やり直してください。",
    abort: "中止",
    done: "ログインしました。もう一度実行してください",
    aborted: "ログインを中止しました",
    failed: (message: string) => `ログインできませんでした: ${message}`,
  },

  logout: {
    title: "AWS からログアウトしますか？",
    description: (profile: string) =>
      `プロファイル「${profileName(profile)}」の、このパソコンに保存されている認証情報を消します。ターミナルの AWS CLI など、同じプロファイルを使うほかのツールもログアウトします。`,
    sso: "SSO のログアウトは、このプロファイルだけでなく、すべての SSO のプロファイルが対象になります（AWS CLI の仕様）。",
    submit: "ログアウト",
    notApplicable: "このプロファイルはブラウザでログインする設定ではないため、ログアウトできません",
    done: "ログアウトしました",
    failed: (message: string) => `ログアウトできませんでした: ${message}`,
  },

  confirm: {
    title: "この SQL を実行しますか？",
    submit: "実行する",
  },

  connectionDialog: {
    add: "接続先を追加",
    edit: "接続先を編集",
    namePlaceholder: "空欄ならクラスター識別子",
  },

  connectionForm: {
    legend: "接続先",
    profile: "AWS プロファイル",
    chooseProfile: "プロファイルを一覧から選ぶ",
    profileNotListed: "一覧にないプロファイル名を入力しています",
    defaultCredentials: "（既定の認証情報）",
    notListed: "（一覧外）",
    profilePlaceholder: "空欄なら既定の認証情報",
    reloadProfiles: "プロファイルの一覧を再読み込み",
    reloadProfilesTitle: "AWS の設定ファイルからプロファイルの一覧を読み直します",
    profilesFailed: "プロファイルの一覧を読み込めませんでした。",
    region: "リージョン",
    enterRegion: "リージョンを入力してください",
    fetch: "クラスターとシークレットを取得",
    fetching: "取得中…",
    fetchFailed: {
      lists: "一覧を取得できませんでした。",
      clusters: "クラスターを取得できませんでした。",
      secrets: "シークレットを取得できませんでした。",
    },
    truncated: (clusters: boolean, secrets: boolean) =>
      `${[...(clusters ? ["クラスター"] : []), ...(secrets ? ["シークレット"] : [])].join("と")}が多いため、一部だけを表示しています。見つからないときは ARN を直接入力してください。`,
    clusterArn: "クラスター ARN",
    chooseCluster: "クラスターを一覧から選ぶ",
    chooseFromList: "一覧から選ぶ",
    noClusters: "Aurora クラスターがありません",
    clusterLabel: (name: string, notes: string[]) => `${name}（${notes.join("、")}）`,
    dataApiOff: "Data API 無効",
    dataApiOffHint: "このクラスターは Data API が無効です。RDS コンソールの「変更」で Data API を有効にしてください。",
    secretArn: "シークレット ARN",
    chooseSecret: "シークレットを一覧から選ぶ",
    noSecrets: "シークレットがありません",
    managedSecret: (name: string) => `${name}（このクラスターの管理シークレット）`,
    secretLabel: (name: string, description: string) => `${name}（${description}）`,
    engine: "DB エンジン",
    chooseEngine: "選択してください",
    test: "接続テスト",
    testing: "テスト中…",
    testTitle:
      "クラスター ARN とシークレット ARN で接続できるか、データベースを指定せずに SELECT 1 を実行して確かめます",
    testOk: "クラスターとシークレットで接続できました",
    testFailed: "接続できませんでした。クラスター ARN とシークレット ARN を確認してください。",
    production: "本番環境（変更系の SQL の前に確認する）",
    problem: {
      name: "名前を入力してください",
      clusterArn: "クラスター ARN を入力してください",
      secretArn: "シークレット ARN を入力してください",
      engine: "DB エンジンを選んでください",
    },
    /** 以前の版から引き継いだ、名前のない接続先の名前。 */
    migratedName: "接続 1",
  },

  tree: {
    label: "接続先",
    add: "接続先を追加",
    empty: "「＋」から接続先を追加してください。",
    transactionNotice: "トランザクション中は、接続先の編集・削除と、トランザクションのタブの実行先の切り替えはできません。",
    filterPlaceholder: "名前で絞り込み",
    filterLabel: "接続先・データベース・テーブル・ビュー・関数・プロシージャの名前で絞り込み",
    filterTitle:
      "接続先・データベース・テーブル・ビュー・関数・プロシージャの名前で絞り込みます（部分一致、大文字と小文字は区別しない）。開いている部分だけを探します",
    clearFilter: "絞り込みを消す",
    clearFilterTitle: "絞り込みを消す（Esc）",
    loginStatus: {
      logged_in: "ログイン済み",
      logged_out: "未ログイン",
      not_applicable: "ブラウザでログインする設定ではありません",
      unknown: "ログイン状態を確かめられませんでした",
      checking: "ログイン状態を確かめています…",
    },
    loginTitle: (profile: string) =>
      `プロファイル「${profileName(profile)}」で、ブラウザから AWS にログイン（AWS CLI を使います）`,
    loginLabel: (name: string, status: string) => `${name} のプロファイルでログイン（${status}）`,
    logoutHead: "ログアウト（ログイン済み）",
    logoutLocked: "実行中・トランザクション中はログアウトできません",
    logoutTitle: (profile: string) =>
      `プロファイル「${profileName(profile)}」の保存された認証情報を消します（AWS CLI を使います）`,
    logoutLabel: (name: string) => `${name} のプロファイルからログアウト（ログイン中）`,
    connectionTitle: (name: string) =>
      `${name}\n右クリックで、この接続先の新しいタブを開く・編集・削除\nダブルクリック（Enter）でデータベースの一覧を開閉`,
    databaseTitle: (name: string) =>
      `${name}\n右クリックで、このデータベースの新しいタブを開く\nダブルクリック（Enter）で中身（テーブル・ビュー・関数など）の一覧を開閉`,
    routineTitle: (name: string) => `${name}\nダブルクリック（Enter）か右クリックで定義を開く`,
    tableTitle: (name: string) =>
      `${name}\nダブルクリック（Enter）で SELECT を新しいタブに開く\n右クリックでテーブル定義を開く`,
    openNeedsLogin: "未ログインのため開けません。右のアイコンからログインしてください",
    openDatabases: "データベースの一覧を開く",
    closeDatabases: "データベースの一覧を閉じる",
    openContents: "中身の一覧を開く",
    closeContents: "中身の一覧を閉じる",
    menuLabel: (name: string) => `${name} のメニュー`,
    menuTitle: "新しいタブで開く・編集・削除",
    menuLocked: "実行中やトランザクション中は編集・削除できません",
    folders: { tables: "テーブル", views: "ビュー", functions: "関数", procedures: "プロシージャ" },
    loadFailed: "一覧を取得できませんでした。",
    loadFailedHint: "閉じてもう一度開くと取り直します。",
    openQuery: "新しいタブで開く",
    edit: "編集",
    remove: "削除",
    tableDefinition: "テーブル定義",
    definition: "定義",
    removeTitle: "接続先を削除しますか？",
    removeDescription: (name: string) => `「${name}」の設定を削除します。DB には何もしません。`,
    removeSubmit: "削除する",
    noMatch: "一致するものがありません（開いている部分だけを探します）",
    noDatabases: "データベースがありません",
    onlySystemDatabases: "表示するデータベースがありません（システムのデータベースは隠しています）",
    noContents: "テーブル・ビュー・関数がありません",
    noEngine: "DB エンジンが未設定です",
    noEngineHint: "⋯ →「編集」で DB エンジンを選んでください",
    notFound: {
      table: "テーブルが見つかりませんでした",
      function: "関数が見つかりませんでした",
      procedure: "プロシージャが見つかりませんでした",
    },
    notFoundHint: "削除されたか、名前が変わった可能性があります",
  },

  favorites: {
    saveTitle: "お気に入りに登録",
    submit: "登録",
    title: "SQL のお気に入り",
    filter: "名前・SQL で絞り込み",
    empty: "まだお気に入りはありません。ツールバーの ☆（お気に入りに追加）か、履歴の ☆ で登録できます。",
    noMatch: "一致するお気に入りはありません。",
    nameLabel: "お気に入りの名前",
    rename: "名前を変える",
    renameNamed: (name: string) => `${name} の名前を変える`,
    remove: "消す",
    removeNamed: (name: string) => `${name} を消す`,
    /** 消す前の確認。名前の部分だけを省略表示にするため、名前の前と後ろに分ける。 */
    confirmRemove: { before: "「", after: "」をお気に入りから消しますか？元に戻せません" },
    nameRequired: "名前を入力してください",
    nameTooLong: (limit: number) => `名前は ${limit} 文字以内にしてください`,
    noSql: "登録する SQL がありません",
    sqlTooLong: (limit: number) => `SQL が長すぎるため登録できません（${limit.toLocaleString("ja-JP")} 文字まで）`,
  },

  history: {
    title: "SQL の実行履歴",
    limit: (limit: number) => `（新しい順。最大 ${limit} 件）`,
    saveFailed:
      "端末の保存領域が足りず、履歴を保存できませんでした。アプリを閉じると、保存できなかった分の履歴は消えます。不要なタブを閉じるか、履歴を消してください",
    filter: "SQL・接続先・データベースで絞り込み",
    empty: "まだ履歴はありません。実行した SQL がここに残ります。",
    noMatch: "一致する履歴はありません。",
    truncatedInsert: "SQL が長すぎて先頭だけを残しているため、エディタには入れられません",
    truncatedFavorite: "SQL が長すぎて先頭だけを残しているため、お気に入りに登録できません",
    truncated: "長すぎるため先頭だけを残しています",
    uncertainTitle: "応答が届かなかったなどの理由で、DB で実行されたかどうか分かりません",
    addFavorite: "お気に入りに登録する",
    addFavoriteAgain: "お気に入りに登録済み。もう一度登録する",
    addFavoriteAgainTitle: "お気に入りに登録済み（別の名前でもう一度登録できます）",
    confirmClear: "履歴をすべて消しますか？元に戻せません",
    clearSubmit: "すべて消す",
    clear: "履歴をすべて消す",
    uncertain: "結果不明",
    failed: "失敗",
    rows: (rows: number, ms: number) => `${rows} 行（${ms} ms）`,
    updated: (rows: number, ms: number) => `${rows} 行更新（${ms} ms）`,
  },

  result: {
    copied: (rows: number) => `${rows} 行をコピーしました`,
    copyFailed: (message: string) => `コピーできませんでした: ${message}`,
    previous: "前へ",
    next: "次へ",
    range: (from: number, to: number, total: number) => `${from}〜${to} 行 / 全 ${total} 行`,
    selected: (rows: number) => `${rows} 行を選択中（Ctrl+C か右クリックでコピー）`,
    save: "保存:",
    saveCsv: (total: number) => `取得した全 ${total} 行を CSV（BOM 付き UTF-8）で保存する`,
    saveJson: (total: number) => `取得した全 ${total} 行を JSON で保存する`,
    saved: (total: number, path: string) => `${total} 行を保存しました: ${path}`,
    saveFailed: (message: string) => `保存できませんでした: ${message}`,
    editTarget: (table: string) => `編集: ${table}`,
    editTargetTitle: (table: string) => `編集の対象: ${table}`,
    addRow: "行を追加",
    setNull: "NULL にする",
    setNullTitle: "選んでいるセルの値を NULL にする",
    deleteRow: "行を削除",
    undoDelete: "削除を取り消す",
    pending: (count: number) => `未保存の変更 ${count} 件`,
    saveChanges: "変更を保存",
    discardChanges: "変更を破棄",
    checking: "編集できるか確かめています…",
    readOnly: (reason: string) => `表示専用: ${reason}`,
    tableEditable: "結果の表（行番号のクリックで行を選んでコピー。矢印キーでセルを選び、Enter か F2 で編集）",
    table: "結果の表（行番号のクリックで行を選んでコピー）",
    columnNotEditable: "この列は編集できません",
    resizeColumn: "ドラッグで列幅を変える",
    deletedTitle: "保存すると削除します",
    deleted: "削除",
    selectRow: "行を選ぶ（Shift で範囲、Ctrl で追加）",
    unsaved: "保存していない変更",
    cellLabel: (column: string) => `${column} の値`,
    addedTitle: "保存すると追加します",
    added: "追加",
    defaultValue: "（既定値）",
    updated: (rows: number) => `${rows} 行が更新されました。`,
    copy: (rows: number) => `コピー（${rows} 行）`,
  },

  definition: {
    name: "名前",
    type: "型",
    kind: "種類",
    ddl: "CREATE 文",
    table: {
      reload: "テーブル定義を取得し直す",
      view: "ビュー",
      columns: (count: number) => `カラム（${count}）`,
      default: "既定値",
      extra: "その他",
      comment: "コメント",
      primaryKey: "主キー",
      nullable: "可",
      notNullable: "不可",
      noDefault: "なし",
      indexes: (count: number) => `インデックス（${count}）`,
      noIndexes: "インデックスはありません",
      column: "カラム",
      method: "方式",
      unique: "一意",
      foreignKeys: (count: number) => `外部キー（${count}）`,
      noForeignKeys: "外部キーはありません",
      references: "参照先",
      onUpdate: "更新時",
      onDelete: "削除時",
      postgresDdlNote:
        "PostgreSQL には CREATE 文を出す命令がないため、カタログから組み立てています。パーティション、継承、権限、トリガーなどは含みません。",
    },
    routine: {
      reload: "定義を取得し直す",
      function: "関数",
      procedure: "プロシージャ",
      parameters: (count: number) => `引数（${count}）`,
      noParameters: "引数はありません",
      noName: "（名前なし）",
      returns: "戻り値",
      unknown: "不明",
      mysqlNoDdl: "CREATE 文を表示する権限がありません（作成した人か、SHOW_ROUTINE 権限などを持つ人だけが見られます）。",
    },
  },

  settings: {
    title: "設定",
    tabs: "設定の種類",
    general: "全般",
    result: "結果の表",
    tree: "接続先のツリー",
    language: "表示言語",
    copyWithHeader: "行のコピーで列名も付ける",
    copyWithHeaderDescription: "行を Ctrl+C や右クリックでコピーするとき、1 行目に列名を付けます",
    csvFormulaGuard: "CSV の値が数式として動かないようにする",
    csvFormulaGuardDescription:
      "CSV で保存するとき、=、+、-、@ などで始まる文字列の先頭に ' を付けます。Excel などで開いたときに数式として動くのを防ぎます（数値はそのままです）",
    includeSystem: "システムのデータベースも表示する",
    includeSystemDescription:
      "information_schema などを、ツリーと実行先のデータベースの選択肢に出します（起動するたびにオフに戻ります）",
  },

  /** 実行の前に確かめる理由（sql.ts）。 */
  danger: {
    drop: "DROP を含む文は、オブジェクトや列を削除します。",
    truncate: "TRUNCATE 文はテーブルのすべての行を削除します。",
    noWhere: (word: string) => `WHERE 句のない ${word} は、テーブルのすべての行が対象になります。`,
    production: "本番環境として設定した接続先で、データや定義を変更する可能性のある文を実行します。",
  },

  format: {
    /** `line` と `column` は読み取れなかった位置。`selected` なら、選択範囲の中で数えた位置。 */
    failedAt: (line: string, column: string, selected: boolean) =>
      `SQL を整形できませんでした（${selected ? "選択範囲の " : ""}${line} 行目 ${column} 文字目あたり）。`,
    failed: "SQL を整形できませんでした。",
    hintSyntax: "閉じていない引用符など、読み取れない書き方がないか確かめてください",
    hintEngine:
      "接続先の DB エンジンを設定すると（左の一覧の ⋯ →「編集」）、そのエンジンの書き方で整形できます",
    hintTarget: "実行先を選ぶと、そのエンジン（MySQL / PostgreSQL）の書き方で整形できます",
  },

  /** 結果を編集できない理由（gridEdit.ts）。 */
  notEditable: {
    simpleSelectOnly: "1 つのテーブルからの単純な SELECT の結果だけを編集できます",
    ambiguous: "DB の設定によって解釈が変わる SQL の結果は編集できません",
    unsupported: (word: string) => `${word} を含む SELECT の結果は編集できません`,
    tableNotFound: "テーブルが見つかりませんでした",
    view: "ビューの結果は編集できません",
    columnMismatch: "結果の列をテーブルの列と対応付けられませんでした",
    noPrimaryKey: "主キーがないテーブルは編集できません（行を特定できないため）",
    keyMissing: (columns: string[]) => `主キーの列（${columns.join(", ")}）が結果にないため編集できません`,
    keyNotEditable: (column: string) =>
      `主キーの列（${column}）がバイナリや配列の型、または生成列のため編集できません`,
  },
};

/** 文言の形。英語もこの形に合わせる。 */
export type Messages = typeof ja;
