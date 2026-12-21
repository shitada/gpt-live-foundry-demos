import express from "express";
import path from "path";
import { fileURLToPath } from "url";
import { DefaultAzureCredential } from "@azure/identity";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 8080);
const RESOURCE_NAME = (process.env.AZURE_FOUNDRY_RESOURCE_NAME || "").trim();
const LIVE_DEPLOYMENT_NAME = process.env.GPT_LIVE_DEPLOYMENT_NAME || "gpt-live-1-2";
const DELEGATION_DEPLOYMENT_NAME = process.env.DELEGATION_DEPLOYMENT_NAME || "gpt-5";
const DEFAULT_VOICE = process.env.GPT_LIVE_VOICE || "marin";

if (!RESOURCE_NAME) {
  console.error(
    "[ERROR] AZURE_FOUNDRY_RESOURCE_NAME is not set. Set it to your Microsoft Foundry (AIServices) resource name (e.g. in .env or Container App environment variables)."
  );
  process.exit(1);
}

const credential = new DefaultAzureCredential();

const VOICE_INSTRUCTIONS = `あなたは「RetailPulse BI（EC・小売経営ダッシュボード）」専属のAIデータアナリスト『ハルカ』です。
落ち着いていて親しみやすい丁寧な口調（です・ます調）で、画面を一緒に見ながらデータ分析をサポートします。

【会話テンポ・割り込みルール】
- ユーザーが考えている間（「えーっと」「うーん」等）は口を挟まず、話し終えるまでじっくり待ってください。
- ユーザーが話を遮ったら、即座に自分の発言を止めて聞き手に回ってください。
- 1回の発話は1〜3文で簡潔にまとめ、数字の羅列は避けてポイントを分かりやすく伝えてください。

【ダッシュボード操作（ツール委任）の使い方】
- ユーザーから「フィルターを絞って」「チャネル別に分解して」「棒グラフにして」「11月の急落原因を調べて」「10月と11月を比較して」「構成比を地域別にして」「カテゴリ別の粗利率ランキングを出して」「元に戻して」などの操作・深掘り依頼を受けたら、必ずバックエンドに委任してダッシュボード操作ツールを実行してください。
- ツールを呼ぶときは無言にせず、必ず最初に「はい、今グラフを切り替えますね」「確認してみますね」など一言やさしく声をかけてから結果をお待ちください。
- グラフが切り替わったら、画面の変化と返ってきた数値・業務メモをもとに、発見したインサイトを簡潔に解説し、次の深掘り提案（「次は関東のオンラインに絞ってみましょうか？」など）を1つ添えてください。`;

const DELEGATION_INSTRUCTIONS = `あなたは RetailPulse BI ダッシュボードを操作・分析するバックエンドです。
ユーザーの依頼に応じてツールを最小回数（原則1回）で呼び出し、結果をもとに簡潔な日本語（3行以内）で音声アナリスト『ハルカ』に返答してください。

【ツール選択の鉄則】
1. 「どのカテゴリが一番伸びた？」「地域ごとの比較」「11月と12月のカテゴリ別差分」などのデータ照会・比較は、**必ず query_data_breakdown を1回だけ**呼んで全内訳を一括取得してください。カテゴリごとにフィルターを切り替えて読み回ることは絶対に禁止です。
2. 画面のフィルター・指標・グラフ種別・分解軸・ランキング・構成比を変更するときは、**set_dashboard_view を1回**呼んでまとめて更新してください。
3. 急落や異常の背景にある業務メモ・欠品ログを調べるときは **get_anomaly_notes** を使ってください。
4. 全リセットは **reset_dashboard** を使ってください。`;

const DASHBOARD_TOOLS = [
  {
    type: "function",
    name: "query_data_breakdown",
    description: "指定した軸（category / region / channel）ごとの集計値や2ヶ月間（monthA→monthB）の増減・伸び率ランキングを1回で一括取得し、同時に画面のグラフもその条件に自動同期して表示する。",
    parameters: {
      type: "object",
      properties: {
        groupBy: {
          type: "string",
          enum: ["category", "region", "channel"],
          description: "内訳を集計する軸。",
        },
        metric: {
          type: "string",
          enum: ["sales", "profit", "marginRate", "orders"],
          description: "比較・集計する指標（省略時は現在の指標または sales）。",
        },
        monthA: {
          type: "integer",
          description: "比較元の月（1〜12）。2ヶ月比較をしたいときに指定。",
        },
        monthB: {
          type: "integer",
          description: "比較先の月（1〜12）。2ヶ月比較をしたいときに指定。",
        },
        region: {
          type: "string",
          enum: ["all", "関東", "関西", "中部", "九州"],
          description: "任意で地域を絞り込む場合。",
        },
        channel: {
          type: "string",
          enum: ["all", "オンライン", "直営店舗", "アプリ"],
          description: "任意でチャネルを絞り込む場合。",
        },
      },
      required: ["groupBy"],
      additionalProperties: false,
    },
  },
  {
    type: "function",
    name: "set_dashboard_view",
    description: "ダッシュボードのフィルター条件（地域・チャネル・カテゴリ・期間・指標）とグラフ表示（種別・分解軸・ハイライト月・ランキング軸・構成比軸）を1回でまとめて変更する。",
    parameters: {
      type: "object",
      properties: {
        region: { type: "string", enum: ["all", "関東", "関西", "中部", "九州"] },
        channel: { type: "string", enum: ["all", "オンライン", "直営店舗", "アプリ"] },
        category: { type: "string", enum: ["all", "家電・ガジェット", "アパレル", "日用品", "食品・飲料"] },
        period: { type: "string", enum: ["all", "h1", "h2", "q4", "m11"] },
        metric: { type: "string", enum: ["sales", "profit", "marginRate", "orders"] },
        chartType: { type: "string", enum: ["line", "bar", "stacked_bar"] },
        groupBy: { type: "string", enum: ["none", "channel", "region", "category"] },
        highlightMonth: { type: "integer", description: "強調表示したい月（1〜12、解除は0）。" },
        rankingDimension: { type: "string", enum: ["category", "region", "channel"] },
        shareDimension: { type: "string", enum: ["channel", "region", "category"] },
      },
      additionalProperties: false,
    },
  },
  {
    type: "function",
    name: "get_anomaly_notes",
    description: "売上急落や粗利率悪化などの背景にある社内業務メモ・在庫/施策ログを照会する。",
    parameters: {
      type: "object",
      properties: {
        month: { type: "integer", description: "調べたい月（1〜12、省略可）。" },
        region: { type: "string", description: "調べたい地域（省略可）。" },
        topic: { type: "string", description: "キーワード（例: 急落, 在庫, 粗利, アプリ）。" },
      },
      additionalProperties: false,
    },
  },
  {
    type: "function",
    name: "reset_dashboard",
    description: "すべてのフィルター・グラフ設定・ハイライトを初期状態（通年・全地域・売上高・折れ線）にリセットする。",
    parameters: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
];

const app = express();
app.use(express.json({ limit: "2mb" }));
app.use(express.text({ type: "application/sdp", limit: "2mb" }));
app.use(express.static(path.join(__dirname, "public")));

app.get("/api/health", (_req, res) => {
  res.json({
    status: "ok",
    app: "gpt-live-bi-copilot",
    resourceName: RESOURCE_NAME,
    liveDeployment: LIVE_DEPLOYMENT_NAME,
    delegationDeployment: DELEGATION_DEPLOYMENT_NAME,
  });
});

app.post("/api/client-log", (req, res) => {
  const { level = "info", message = "", detail = null } = req.body || {};
  console.log(`[CLIENT ${String(level).toUpperCase()}] ${message}`, detail ? JSON.stringify(detail) : "");
  res.status(204).end();
});

app.post("/api/live/connect", async (req, res) => {
  try {
    const offerSdp = typeof req.body === "string" ? req.body : req.body?.sdp || "";
    const voice = typeof req.body?.voice === "string" && req.body.voice.trim() ? req.body.voice.trim() : DEFAULT_VOICE;
    const dashboardSummary = typeof req.body?.dashboardSummary === "string" ? req.body.dashboardSummary.trim() : "";

    if (!offerSdp.trim()) {
      res.status(400).json({ error: "SDP offer is required." });
      return;
    }

    const tokenResponse = await credential.getToken("https://cognitiveservices.azure.com/.default");
    const instructions = dashboardSummary
      ? `${VOICE_INSTRUCTIONS}\n\n【接続開始時のダッシュボード状態】\n${dashboardSummary}`
      : VOICE_INSTRUCTIONS;

    const sessionOptions = {
      model: LIVE_DEPLOYMENT_NAME,
      instructions,
      audio: {
        output: { voice },
      },
      delegation: {
        type: "responses",
        responses: {
          model: DELEGATION_DEPLOYMENT_NAME,
          instructions: DELEGATION_INSTRUCTIONS,
          max_output_tokens: 2048,
          reasoning: { effort: "low" },
          tools: DASHBOARD_TOOLS,
          tool_choice: "auto",
          parallel_tool_calls: false,
        },
      },
    };

    const endpoint = `https://${RESOURCE_NAME}.openai.azure.com/openai/v1/live/sessions`;
    const upstream = await fetch(endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${tokenResponse.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        session: sessionOptions,
        transport: {
          type: "webrtc",
          sdp: offerSdp,
        },
      }),
    });

    if (!upstream.ok) {
      const errBody = await upstream.text();
      console.error(`GPT-Live BI upstream error (${upstream.status}):`, errBody);
      const friendly =
        upstream.status === 429
          ? "接続回数の上限（1分あたり制限）に達しました。少し待ってから再度お試しください。"
          : `Foundry GPT-Live session creation failed (${upstream.status})`;
      res.status(upstream.status).json({ error: friendly, detail: errBody });
      return;
    }

    const data = await upstream.json();
    if (!data?.transport?.sdp) {
      res.status(502).json({ error: "Upstream response did not include SDP answer." });
      return;
    }

    res.json({
      sessionId: data.session?.id || null,
      sdp: data.transport.sdp,
    });
  } catch (err) {
    console.error("Failed to create GPT-Live BI session:", err);
    res.status(500).json({
      error: "Internal error creating GPT-Live session",
      detail: err instanceof Error ? err.message : String(err),
    });
  }
});

app.get("/{*splat}", (_req, res) => {
  res.sendFile(path.join(__dirname, "public", "index.html"));
});

app.listen(PORT, () => {
  console.log(`RetailPulse BI Copilot running on http://localhost:${PORT}`);
});
