// ロボットの動き（ダンス・感情）を使った Function Calling（Python 版の 12_move_tool.py に当たる）。
import { CAMERA_TOOL, type Demo, LLM_MODEL, REACHY_MINI_SYSTEM_PROMPT, buildMoveTool, createResponse, outputText, respondWithTools } from '../common';

export const demo: Demo = {
    title: '12 LLM がダンスを選ぶ',
    async run(ctx) {
        const userInput = ctx.input('元気な感じで踊ってみて');
        ctx.log(`あなた: ${userInput}`);
        const { registry, tool } = await buildMoveTool();
        let response = await createResponse({
            model: LLM_MODEL,
            instructions: REACHY_MINI_SYSTEM_PROMPT,
            tools: [CAMERA_TOOL, tool],
            input: userInput,
        });
        response = await respondWithTools(ctx, response, { registry, instructions: REACHY_MINI_SYSTEM_PROMPT });
        ctx.log(`Reachy Mini: ${outputText(response)}`);
    },
};
