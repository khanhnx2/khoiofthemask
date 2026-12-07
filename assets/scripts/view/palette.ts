import { Color } from 'cc';

export function hex(h: string, alpha = 255): Color {
    const c = new Color();
    Color.fromHEX(c, h);
    c.a = alpha;
    return c;
}

export function withAlpha(c: Color, alpha: number): Color {
    return new Color(c.r, c.g, c.b, Math.max(0, Math.min(255, Math.round(alpha))));
}

/** Cave palette: deep blue stone, teal glow edges, warm lantern light. */
export const PALETTE = {
    background: hex('#0b0f1f'),
    backgroundDeep: hex('#070a16'),
    wall: hex('#1b2340'),
    wallInner: hex('#141a31'),
    wallEdge: hex('#36e0c8'),
    spike: hex('#ff4d6d'),
    exit: hex('#ffd166'),
    firefly: hex('#fff27a'),
    coin: hex('#ffb703'),
    coinDark: hex('#c77d00'),
    star: hex('#ffe066'),
    shield: hex('#4cc9f0'),
    magnet: hex('#f72585'),
    freeze: hex('#a0e7ff'),
    bat: hex('#9b5de5'),
    batEye: hex('#ffdd00'),
    dart: hex('#ff7b00'),
    trap: hex('#3a2f55'),
    darkness: hex('#05030a'),
    darknessEdge: hex('#7b2ff7'),
    snake: hex('#3fa34d'),
    snakeDark: hex('#2b7a37'),
    snakeBelly: hex('#c9e265'),
    snakeAlert: hex('#ff2e3f'),
    chaser: hex('#16121f'),
    chaserScale: hex('#2a2238'),
    chaserEdge: hex('#b14dff'),
    chaserEye: hex('#ff3b3b'),
    bomb: hex('#2a2140'),
    bombShine: hex('#5a4a86'),
    bombBand: hex('#e63946'),
    bombFuse: hex('#c9a26b'),
    blast: hex('#ff7b00'),
    blastCore: hex('#ffe066'),
    bow: hex('#ff5fa2'),
    bowDark: hex('#c2387a'),
    blush: hex('#ff8fb1'),
    heroBoy: hex('#3a7bd5'),
    heroGirl: hex('#d64f97'),
    heroDad: hex('#2f8f5b'),
    glasses: hex('#f1f5ff'),
    text: hex('#f1f5ff'),
    textDim: hex('#8f9bc4'),
    panel: hex('#121834', 235),
    button: hex('#2a3566'),
    buttonAccent: hex('#e5484d'),
    buttonGood: hex('#2fbf9b'),
    eye: hex('#1a1020'),
};
