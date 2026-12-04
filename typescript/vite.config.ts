import { defineConfig, loadEnv } from 'vite';

// リポジトリ直下の .env（Python 版と同じファイル）を読む。
//   HF_TOKEN       ブラウザに渡す（ロボットにつなぐための Hugging Face のトークン）。ローカルの開発サーバーでだけ使う
//   OPENAI_API_KEY ブラウザには渡さない。開発サーバーが /openai への要求に付けて OpenAI に中継する
export default defineConfig(({ mode }) => {
    const env = loadEnv(mode, '..', '');
    return {
        envDir: '..',
        envPrefix: ['VITE_', 'HF_TOKEN'],
        server: {
            port: 5173,
            proxy: {
                '/openai': {
                    target: 'https://api.openai.com',
                    changeOrigin: true,
                    rewrite: (path) => path.replace(/^\/openai/, '/v1'),
                    headers: { Authorization: `Bearer ${env.OPENAI_API_KEY ?? ''}` },
                },
            },
        },
    };
});
