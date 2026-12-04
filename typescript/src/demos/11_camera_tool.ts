// カメラ画像を使った Function Calling（Python 版の 11_camera_tool.py に当たる）。
import { CAMERA_TOOL, type Demo, LLM_MODEL, REACHY_MINI_SYSTEM_PROMPT, createResponse, outputText, respondWithTools } from '../common';

export const demo: Demo = {
    title: '11 LLM がカメラを使う',
    async run(ctx) {
        const userInput = ctx.input('今カメラに何が見えるか教えて');
        ctx.log(`あなた: ${userInput}`);
        let response = await createResponse({
            model: LLM_MODEL,
            instructions: REACHY_MINI_SYSTEM_PROMPT,
            tools: [CAMERA_TOOL],
            input: userInput,
        });
        if (response.output.some((item) => item.type === 'function_call')) {
            ctx.log('カメラ撮影の呼び出しが検出されました。画像を取得して回答に反映します...');
        }
        response = await respondWithTools(ctx, response, { instructions: REACHY_MINI_SYSTEM_PROMPT });
        ctx.log(`Reachy Mini: ${outputText(response)}`);
    },
};
