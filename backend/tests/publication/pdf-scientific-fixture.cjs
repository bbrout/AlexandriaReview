const PDFDocument = require('pdfkit');
const fontkit = require('fontkit');
const fs = require('node:fs');

const destination = process.argv[2];

const fonts = {
    Mathematics:
        '/usr/share/fonts/truetype/dejavu/DejaVuMathTeXGyre.ttf',
    Serif:
        '/usr/share/fonts/truetype/dejavu/DejaVuSerif.ttf',
    Unicode:
        '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf'
};

const equations = [
    ['Serif', 'E = mc²'],
    ['Serif', '∇ · E = ρ / ε₀'],
    ['Mathematics', '∫ f(x) dx'],
    ['Mathematics', 'α + β = γ'],
    ['Mathematics', 'λ = 21 cm'],
    ['Serif', 'Σ xᵢ²'],
    ['Serif', '√(a² + b²)'],
    ['Mathematics', 'Δν = 1420 MHz']
];

const unicode =
    'Unicode: café, Ångström, μ, Ω, ±, ≤, ≥, ∞';

const finalEquation = 'v = c Δν / ν₀';

const requiredText = [
    ['Mathematics', 'Scientific fidelity regression'],
    ...equations,
    ['Unicode', unicode],
    ['Mathematics', 'Figure 2: Synthetic scientific image'],
    ['Unicode', 'Reference frequency: 1420 MHz'],
    ['Serif', finalEquation]
];

const loaded = {};

for (const [name, path] of Object.entries(fonts)) {
    loaded[name] = fontkit.openSync(path);
}

for (const [name, text] of requiredText) {
    for (const character of text) {
        const cp = character.codePointAt(0);

        if (loaded[name].glyphForCodePoint(cp).id === 0) {
            throw new Error(
                `Missing glyph ${character} U+${cp.toString(16)} in ${name}`
            );
        }
    }

    console.log(
        'PASS: Glyph coverage:',
        name,
        text
    );
}

const doc = new PDFDocument({
    size: 'A4',
    margin: 50,
    info: {
        Title: 'Alexandria Review Scientific Fidelity Fixture',
        Author: 'Synthetic regression fixture'
    }
});

const output = fs.createWriteStream(destination, {
    flags: 'wx',
    mode: 0o600
});

doc.pipe(output);

for (const [name, path] of Object.entries(fonts)) {
    doc.registerFont(name, path);
}

doc.font('Mathematics')
    .fontSize(20)
    .text('Scientific fidelity regression');

doc.moveDown();

for (const [name, equation] of equations) {
    doc.font(name)
        .fontSize(16)
        .text(equation);
}

doc.moveDown();

doc.font('Unicode')
    .fontSize(12)
    .text(unicode);

doc.save();

doc.lineWidth(1)
    .moveTo(80, 620)
    .lineTo(480, 620)
    .moveTo(80, 620)
    .lineTo(80, 400)
    .stroke();

doc.strokeColor('blue')
    .moveTo(80, 610)
    .bezierCurveTo(
        150, 600,
        220, 440,
        480, 420
    )
    .stroke();

doc.restore();

doc.addPage();

doc.font('Mathematics')
    .fontSize(18)
    .text('Figure 2: Synthetic scientific image');

const image = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a9p0AAAAASUVORK5CYII=',
    'base64'
);

doc.image(image, 80, 150, {
    width: 100,
    height: 100
});

doc.font('Unicode')
    .fontSize(12)
    .text(
        'Reference frequency: 1420 MHz',
        80, 300
    );

doc.font('Serif')
    .fontSize(16)
    .text(finalEquation);

output.on('finish', () => {
    console.log('PASS: Scientific fixture generated');
});

output.on('error', error => {
    console.error(error.message);
    process.exitCode = 1;
});

doc.end();
