// カメラで1枚撮影し、正常に撮影できたかを表示する（Python 版の 06_camera.py に当たる）。
import { type Demo, getFrame } from '../common';

export const demo: Demo = {
    title: '06 撮影する',
    async run({ log, video, showImage }) {
        const canvas = await getFrame(video);
        const { data, width, height } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
        showImage(canvas.toDataURL('image/jpeg'));

        // data は RGBA の順に 1 画素 4 バイト
        const n = width * height;
        const sums = [0, 0, 0];
        let min = 255, max = 0, sq = 0;
        for (let i = 0; i < data.length; i += 4) {
            for (let c = 0; c < 3; c++) {
                const v = data[i + c];
                sums[c] += v;
                sq += v * v;
                min = Math.min(min, v);
                max = Math.max(max, v);
            }
        }
        const mean = (sums[0] + sums[1] + sums[2]) / (n * 3);
        const std = Math.sqrt(sq / (n * 3) - mean * mean);
        log(`大きさ     : 幅 ${width} x 高さ ${height}`);
        log(`画素値     : min=${min}  max=${max}  mean=${mean.toFixed(1)}`);
        log(`ch別の平均 : R=${(sums[0] / n).toFixed(1)}  G=${(sums[1] / n).toFixed(1)}  B=${(sums[2] / n).toFixed(1)}`);

        if (max === 0) log('❌ 完全な黒画像（全画素が 0）→ カメラから映像が届いていません');
        else if (std < 1.0) log('⚠️  ほぼ単色の画像 → レンズが覆われているか、別デバイスの可能性');
        else log('✅ 正常に撮影されました（右上に表示しています）');
    },
};
