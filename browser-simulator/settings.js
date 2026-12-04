// 設定（右上の歯車のアイコンから開くモーダルダイアログ）。今はシステムプロンプトと場面。
//
// - システムプロンプトは、このブラウザーの localStorage に覚えておく（開き直しても残るように）。
//   覚えておけない（プライベートウィンドウなど）ときも、そのページを開いている間は使える
// - 場面は URL の ?scene= で選ぶ（モデルを読み直すため、ページごと開き直す）。main.js の読み込みと同じ。
//   ロボット対ロボット（duel）だけは別のページ（duel.html）なので、そちらを開く。duel.html も同じ設定で場面を選べる
// - 既定のシステムプロンプトはサーバー（src/exp/serve_web.py）の 1 か所に書き、/api/defaults から取る
//
// 将来、ゲーム（チェスなど）の設定を足すときは、ダイアログに項目を足し、ここで読み書きする。

const PROMPT_KEY = "reachy-mini.systemPrompt";

// 設定の「場面」の選択肢（値 → 表示）。2 つのページ（index.html、duel.html）で同じものを出すので、ここにだけ書く
export const SCENE_CHOICES = {
  minimal: "机とリンゴ・クロワッサン・アヒル（minimal）",
  empty: "ロボットと床だけ（empty）",
  connect4: "四目並べ（Reachy Mini と対戦）",
  duel: "四目並べ（ロボット対ロボット。見て楽しむ）",
};

/** 場面を開く URL。duel は duel.html、それ以外は index.html?scene=… */
export function sceneUrl(scene) {
  if (scene === "duel") return new URL("./duel.html", location.href).href;
  const url = new URL("./index.html", location.href);
  url.searchParams.set("scene", scene);
  return url.href;
}

function load(key) {
  try { return localStorage.getItem(key); } catch { return null; }
}

function store(key, value) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch { /* 覚えておけなくても、このページの間は使える */ }
}

export class Settings {
  /**
   * @param el { dialog, open（ボタン）, prompt（textarea）, scene（select）, reset（ボタン） }。
   *   prompt と reset は、会話のないページ（duel.html）では渡さない
   */
  constructor(el, { scene }) {
    this.el = el;
    this.scene = scene;
    this.defaultPrompt = "";
    this.systemPrompt = load(PROMPT_KEY); // null なら既定
    this.onBeforeSceneChange = () => {};

    for (const [value, label] of Object.entries(SCENE_CHOICES)) el.scene.add(new Option(label, value));
    el.open.addEventListener("click", () => this.open());
    el.reset?.addEventListener("click", () => { el.prompt.value = this.defaultPrompt; });
    // フォームの method="dialog" で、押したボタンの value が returnValue に入る（Esc で閉じたときは空）
    el.dialog.addEventListener("close", () => {
      if (el.dialog.returnValue === "save") this.save();
    });
  }

  /** サーバーから既定のシステムプロンプトを取る。取れなくても（サーバーが古いなど）設定画面は使える */
  async loadDefaults() {
    try {
      const res = await fetch("./api/defaults", { cache: "no-store" });
      if (res.ok) this.defaultPrompt = (await res.json()).instructions ?? "";
    } catch { /* 既定は空欄のまま。空欄ならサーバーが既定を使う */ }
  }

  open() {
    if (this.el.prompt) this.el.prompt.value = this.systemPrompt ?? this.defaultPrompt;
    this.el.scene.value = this.scene;
    this.el.dialog.returnValue = "";
    this.el.dialog.showModal();
  }

  save() {
    if (this.el.prompt) {
      const prompt = this.el.prompt.value.trim();
      // 既定と同じなら覚えない（既定がサーバーで変わったときに、古い既定が残らないように）
      this.systemPrompt = prompt && prompt !== this.defaultPrompt.trim() ? prompt : null;
      store(PROMPT_KEY, this.systemPrompt);
    }
    if (this.el.scene.value !== this.scene) {
      this.onBeforeSceneChange();
      location.href = sceneUrl(this.el.scene.value);
    }
  }

  /** 会話を始めるときに送るシステムプロンプト。空文字ならサーバーが既定を使う */
  get instructions() {
    return this.systemPrompt ?? "";
  }
}
