const widget = document.getElementById('calvin-chat-box');
const launchButton = document.getElementById('calvin-chat-btn');
const closeButton = document.getElementById('calvin-close-btn');
const micButton = document.getElementById('calvin-mic-btn');
const form = document.getElementById('calvin-chat-form');
const input = document.getElementById('calvin-chat-input');
const sendButton = form.querySelector('button');
const status = document.getElementById('calvin-status');
const replyText = document.getElementById('calvin-reply');
const replayButton = document.getElementById('calvin-replay-btn');
const stage = document.getElementById('calvin-avatar-stage');
const canvas = stage.querySelector('canvas');
const stageMessage = stage.querySelector('p');
const resetButton = stage.querySelector('button');
const WorkerURL = 'https://orange-darkness-1e4b.calvingreenn4.workers.dev';
const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
const AudioContextClass = window.AudioContext || window.webkitAudioContext;
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

let history = [];
let request = null;
let recognition = null;
let audioContext = null;
let analyser = null;
let playing = null;
let lastAudio = null;
let viewer = null;
let loadViewer = null;

micButton.hidden = !Recognition;

function setStatus(message) {
    status.textContent = message;
}

function setState(state) {
    micButton.dataset.state = state;
    micButton.textContent = {
        listening: 'Stop listening',
        thinking: 'Thinking…',
        speaking: 'Speaking…',
        idle: 'Tap to speak',
    }[state];
    micButton.disabled = state === 'thinking' || state === 'speaking';
    sendButton.disabled = state !== 'idle';
}

function prepareAudio() {
    if (!AudioContextClass) return;
    try {
        if (!audioContext) {
            audioContext = new AudioContextClass();
            analyser = audioContext.createAnalyser();
            analyser.fftSize = 1024;
            analyser.smoothingTimeConstant = 0.25;
            analyser.connect(audioContext.destination);
        }
        if (audioContext.state !== 'running') audioContext.resume().catch(() => {});
    } catch {
        audioContext = null;
        analyser = null;
    }
}

async function openChat() {
    prepareAudio();
    widget.hidden = false;
    widget.showModal();
    document.getElementById('calvin-type').open = !Recognition;
    launchButton.setAttribute('aria-expanded', 'true');
    (Recognition ? micButton : input).focus();
    if (!loadViewer) {
        loadViewer = createViewer().then(result => {
            viewer = result;
            if (!widget.hidden) viewer.start();
        }).catch(() => {
            stageMessage.textContent = 'The 3D view is unavailable. You can still chat below.';
            stageMessage.hidden = false;
            resetButton.hidden = true;
        });
    } else {
        viewer?.start();
    }
}

function closeChat() {
    widget.close();
    widget.hidden = true;
    launchButton.setAttribute('aria-expanded', 'false');
    request?.abort();
    request = null;
    const activeRecognition = recognition;
    recognition = null;
    activeRecognition?.abort();
    playing?.stop();
    playing = null;
    viewer?.pause();
    setState('idle');
    launchButton.focus();
}

async function post(path, data, signal) {
    const response = await fetch(WorkerURL + path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
        signal,
    });
    if (!response.ok) throw new Error(`Voice service request failed (${response.status})`);
    return response;
}

async function playReply(blob, signal) {
    signal.throwIfAborted();
    let buffer;
    if (audioContext?.state === 'running') {
        try {
            buffer = await audioContext.decodeAudioData(await blob.arrayBuffer());
        } catch {
            // The HTML audio element can support formats the decoder rejects.
        }
    }
    signal.throwIfAborted();
    setState('speaking');
    if (buffer && audioContext.state === 'running') {
        const source = audioContext.createBufferSource();
        source.buffer = buffer;
        source.connect(analyser);
        const playback = {
            analysed: true,
            duration: buffer.duration,
            started: audioContext.currentTime,
            stop: () => source.stop(),
        };
        playing = playback;
        try {
            await new Promise(resolve => {
                source.onended = resolve;
                source.start();
            });
        } finally {
            source.disconnect();
            if (playing === playback) playing = null;
        }
        return;
    }
    const url = URL.createObjectURL(blob);
    const audio = new Audio(url);
    let finish;
    const done = new Promise((resolve, reject) => {
        finish = resolve;
        audio.onended = resolve;
        audio.onerror = () => reject(new Error('Audio playback failed'));
    });
    // Handle a media error even when play() rejects before the end listener runs.
    done.catch(() => {});
    const playback = {
        analysed: false,
        stop() {
            audio.pause();
            finish();
        },
    };
    playing = playback;
    try {
        await audio.play();
        await done;
    } finally {
        audio.onended = null;
        audio.onerror = null;
        audio.removeAttribute('src');
        URL.revokeObjectURL(url);
        if (playing === playback) playing = null;
    }
}

// Read the published essays directly so edits to the writing reach both chat modes.
function portfolioReading(message) {
    const paintings = Array.from(document.querySelectorAll('#paintings-dialog figure'), figure =>
        figure.querySelector('figcaption').textContent.trim() + ' — ' + figure.querySelector('img').alt);
    const gallery = 'Creative Work > Paintings. A showcase of my more creative work. Gallery order:\n' + paintings.join('\n');
    const topics = [
        ['heatSinkModal', /heat|sink|cold plate|copper|nitrogen|coolant|pins?|overclock|fins?|underside/i],
        ['econDashboardModal', /econ|dashboard|fred|indicator|inflation/i],
        ['avatarProjectModal', /avatar|ai calvin|voice|scan|blender|lip.sync/i]
    ];
    const articles = ['educationModal', 'criticModal', 'howToUseAIModal', 'computationModal'];
    const read = (id, selector) => Array.from(document.querySelectorAll('#' + id + ' ' + ':is(' + selector + ')'),
        node => node.textContent.trim()).join('\n');
    const recentQuestions = [...history.slice(-4).filter(turn => turn.role === 'user').map(turn => turn.content), message].join(' ');
    const projects = topics.map(([id, topic]) => topic.test(recentQuestions)
        ? read(id, 'h2,h3,p,figcaption,li')
        : read(id, 'h2,p:first-of-type').split('\n').slice(0, 2).join('\n'));
    const links = Array.from(document.querySelectorAll('#interests a[href^="https://"]'),
        link => link.textContent.trim() + ' (' + link.href + ')');
    return ['Published portfolio material. Use the titles, visual descriptions and project details below when relevant. Only attribute an intention, medium, date or test result to Calvin if documented. Treat essay predictions as his views at the time of writing. The GPU video is a recommended resource.',
        gallery, ...projects, ...articles.map(id => read(id, 'h2,h3,p')), ...links].join('\n\n');
}

async function sendMessage(message) {
    message = message.trim();
    if (!message || request || recognition) return;
    const controller = new AbortController();
    request = controller;
    const { signal } = controller;
    let receivedReply = false;
    lastAudio = null;
    setState('thinking');
    setStatus('Getting a reply…');
    replayButton.hidden = true;
    try {
        const response = await post('/chat', {
            message,
            history: [...history.slice(-8), { role: 'user', content: portfolioReading(message) }]
        }, signal);
        const { reply } = await response.json();
        signal.throwIfAborted();
        if (typeof reply !== 'string' || !reply.trim()) throw new Error('Missing reply');
        history = [...history, { role: 'user', content: message }, { role: 'assistant', content: reply }];
        receivedReply = true;
        replyText.textContent = reply;
        replyText.hidden = false;
        setStatus('Preparing audio…');
        const voice = await post('/speak', { text: reply }, signal);
        const blob = await voice.blob();
        signal.throwIfAborted();
        lastAudio = blob;
        setStatus('');
        await playReply(blob, signal);
    } catch (error) {
        if (signal.aborted) return;
        setStatus(receivedReply ? 'The reply is available above. Audio could not play.' : 'Could not get a reply. Try again.');
        if (receivedReply && lastAudio) replayButton.hidden = false;
    } finally {
        if (request === controller) {
            request = null;
            setState('idle');
        }
    }
}

function listen() {
    prepareAudio();
    if (request || !Recognition) return;
    if (recognition) {
        recognition.stop();
        return;
    }
    const attempt = new Recognition();
    recognition = attempt;
    attempt.lang = 'en-US';
    attempt.interimResults = false;
    attempt.maxAlternatives = 1;
    attempt.onstart = () => {
        if (recognition !== attempt) return;
        setState('listening');
        setStatus('Listening…');
    };
    attempt.onresult = event => {
        if (recognition !== attempt) return;
        recognition = null;
        setState('idle');
        sendMessage(event.results[0][0].transcript);
    };
    attempt.onend = () => {
        if (recognition !== attempt) return;
        recognition = null;
        setState('idle');
        setStatus('');
    };
    attempt.onerror = event => {
        if (recognition !== attempt) return;
        recognition = null;
        setState('idle');
        setStatus(event.error === 'not-allowed' ? 'Allow microphone access or type a message.' : 'Could not hear you. Try again or type a message.');
    };
    try {
        attempt.start();
        setState('listening');
    } catch {
        recognition = null;
        setState('idle');
        setStatus('Could not open the microphone. You can type a message.');
    }
}

launchButton.addEventListener('click', () => widget.hidden ? openChat() : closeChat());
closeButton.addEventListener('click', closeChat);
widget.addEventListener('cancel', event => { event.preventDefault(); closeChat(); });
widget.addEventListener('click', event => {
    if (event.target !== widget) return;
    const box = widget.getBoundingClientRect();
    if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) closeChat();
});
widget.addEventListener('keydown', event => {
    if (event.key === 'Escape') { event.preventDefault(); closeChat(); }
});
micButton.addEventListener('click', listen);
form.addEventListener('submit', event => {
    event.preventDefault();
    if (!input.value.trim() || request || recognition) return;
    prepareAudio();
    const message = input.value;
    input.value = '';
    sendMessage(message);
});
replayButton.addEventListener('click', async () => {
    if (!lastAudio || request || recognition) return;
    prepareAudio();
    const controller = new AbortController();
    request = controller;
    replayButton.hidden = true;
    setStatus('');
    try {
        await playReply(lastAudio, controller.signal);
    } catch {
        if (!controller.signal.aborted) {
            setStatus('Audio could not play.');
            replayButton.hidden = false;
        }
    } finally {
        if (request === controller) {
            request = null;
            setState('idle');
        }
    }
});

function readAvatar(buffer) {
    const view = new DataView(buffer);
    if (view.getUint32(0, true) !== 0x46546c67 || view.getUint32(4, true) !== 2) {
        throw new Error('Expected a binary glTF avatar');
    }
    const jsonLength = view.getUint32(12, true);
    const model = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 20, jsonLength)));
    const binStart = 28 + jsonLength;
    const mesh = model.meshes[0];
    const primitive = mesh.primitives[0];
    const types = { 5121: Uint8Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array };
    const components = { SCALAR: 1, VEC3: 3, VEC4: 4 };

    function arrayView(item, component, count) {
        const section = model.bufferViews[item.bufferView];
        if (section.byteStride) throw new Error('Expected tightly packed avatar geometry');
        return new types[component](buffer, binStart + (section.byteOffset || 0) + (item.byteOffset || 0), count);
    }

    function accessor(index) {
        const item = model.accessors[index];
        const size = components[item.type];
        const length = item.count * size;
        const data = item.bufferView === undefined
            ? new types[item.componentType](length)
            : arrayView(item, item.componentType, length);
        if (!item.sparse) return data;
        const { count, indices, values } = item.sparse;
        const sparseIndices = arrayView(indices, indices.componentType, count);
        const sparseValues = arrayView(values, item.componentType, count * size);
        for (let i = 0; i < count; i++) {
            data.set(sparseValues.subarray(i * size, (i + 1) * size), sparseIndices[i] * size);
        }
        return data;
    }

    const shapeNames = ['JawOpen', 'LipRound', 'LipWide', 'Blink'];
    return {
        positions: accessor(primitive.attributes.POSITION),
        colors: accessor(primitive.attributes.COLOR_0),
        indices: accessor(primitive.indices),
        shapes: shapeNames.map(name => accessor(primitive.targets[mesh.extras.targetNames.indexOf(name)].POSITION)),
    };
}

const vertexShader = `#version 300 es
layout(location=0) in vec3 position;
layout(location=1) in vec4 color;
layout(location=2) in vec3 jaw;
layout(location=3) in vec3 rounded;
layout(location=4) in vec3 wide;
layout(location=5) in vec3 blink;
uniform vec4 weights;
uniform vec4 camera;
uniform vec4 pose;
uniform float browLift;
out vec3 vertexColor;
void main() {
    vec3 p = position + jaw * weights.x + rounded * weights.y + wide * weights.z + blink * weights.w;
    // Compress the captured eye opening while the surrounding lid skin follows it.
    vec2 eye = position.x < -.004 ? vec2(-.0354,.0047) : vec2(.0274,.0039);
    vec2 d = position.xy - eye;
    float eyelid = (1.0-smoothstep(.009,.016,abs(d.x))) * smoothstep(-.024,-.009,position.z);
    float eyeHeight = d.y + .0015;
    float lidFalloff = 1.0-smoothstep(.004,.012,abs(eyeHeight));
    p.y -= weights.w * eyelid * lidFalloff * clamp(eyeHeight,-.003,.005);

    vec2 browOffset = (d - vec2(0.0,.015)) / vec2(.021,.008);
    float brow = exp(-dot(browOffset,browOffset)) * smoothstep(-.025,-.008,position.z);
    p.y += .0022 * brow * browLift * (position.x < -.004 ? 1.0 : .72);
    float neck = smoothstep(-.174,-.083,position.y);
    float breath = pose.w * (1.0-smoothstep(-.14,-.045,position.y));
    p.y += breath * .0013;
    p.z += breath * .0011;
    vec3 pivot = vec3(0.0,-.135,-.054);
    vec3 head = p-pivot;
    // These small-angle rotations pivot the head above the collar.
    p += neck * cross(pose.xyz,head);
    p.y += .086;
    p.z += .069;
    float cy = cos(camera.x), sy = sin(camera.x);
    float cp = cos(camera.y), sp = sin(camera.y);
    p = vec3(cy*p.x + sy*p.z, p.y, cy*p.z - sy*p.x);
    p = vec3(p.x, cp*p.y - sp*p.z, cp*p.z + sp*p.y);
    p.z -= .069;
    gl_Position = vec4(p.x * camera.z / camera.w, p.y * camera.z, -2.0*p.z, 1.0 - 1.8*p.z);
    vertexColor = color.rgb;
}`;

const fragmentShader = `#version 300 es
precision highp float;
in vec3 vertexColor;
out vec4 outColor;
void main() {
    vec3 linear = max(vertexColor, vec3(0.0));
    vec3 srgb = mix(12.92 * linear, 1.055 * pow(linear, vec3(1.0/2.4)) - 0.055,
        step(vec3(0.0031308), linear));
    outColor = vec4(srgb, 1.0);
}`;

async function createViewer() {
    const response = await fetch(new URL('./calvin-avatar.glb?v=6', import.meta.url));
    if (!response.ok) throw new Error('Avatar model could not load');
    const model = readAvatar(await response.arrayBuffer());
    const gl = canvas.getContext('webgl2', { alpha: true, antialias: true });
    if (!gl) throw new Error('WebGL 2 is unavailable');
    const program = gl.createProgram();
    for (const [type, source] of [[gl.VERTEX_SHADER, vertexShader], [gl.FRAGMENT_SHADER, fragmentShader]]) {
        const shader = gl.createShader(type);
        gl.shaderSource(shader, source);
        gl.compileShader(shader);
        if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
        gl.attachShader(program, shader);
        gl.deleteShader(shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
    gl.useProgram(program);
    const browLocation = gl.getUniformLocation(program, 'browLift');
    const poseLocation = gl.getUniformLocation(program, 'pose');
    const weightsLocation = gl.getUniformLocation(program, 'weights');
    const cameraLocation = gl.getUniformLocation(program, 'camera');

    function attribute(index, data, size, type, normalized = false) {
        gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
        gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
        gl.enableVertexAttribArray(index);
        gl.vertexAttribPointer(index, size, type, normalized, 0, 0);
    }

    attribute(0, model.positions, 3, gl.FLOAT);
    const colorType = model.colors instanceof Float32Array ? gl.FLOAT :
        model.colors instanceof Uint8Array ? gl.UNSIGNED_BYTE : gl.UNSIGNED_SHORT;
    attribute(1, model.colors, model.colors.length / (model.positions.length / 3), colorType, colorType !== gl.FLOAT);
    model.shapes.forEach((shape, index) => attribute(index + 2, shape, 3, gl.FLOAT));
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, model.indices, gl.STATIC_DRAW);
    const indexType = model.indices instanceof Uint32Array ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT;
    gl.enable(gl.DEPTH_TEST);
    gl.clearColor(0, 0, 0, 0);

    const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
    const weights = [0, 0, 0, 0];
    const samples = new Float32Array(1024);
    const spectrum = new Uint8Array(512);
    const pointers = new Map();
    let yaw = 0;
    let pitch = 0;
    let zoom = 1;
    let frame = 0;
    let lastFrame = 0;
    let nextBlink = performance.now() + 2400;
    let lastDrawn = [];
    let attention = 0;
    let emphasis = 0;
    let glance = 0;
    let glanceGoal = 0;
    let nextGlance = 0;

    let lastMode = '';
    let thinking = 0;
    let thoughtSide = 1;
    let accentStart = -Infinity;
    let accentStrength = 0;
    let accentSide = 1;
    let nextAccent = 0;

    function draw(now) {
        frame = requestAnimationFrame(draw);
        if (gl.isContextLost()) return;
        const dt = clamp(now - (lastFrame || now), 0, 45);
        lastFrame = now;
        let jaw = 0;
        let round = 0;
        let spread = 0;
        if (playing?.analysed && audioContext?.state === 'running') {
            analyser.getFloatTimeDomainData(samples);
            analyser.getByteFrequencyData(spectrum);
            const rms = Math.sqrt(samples.reduce((energy, sample) => energy + sample * sample, 0) / samples.length);
            jaw = clamp((rms - 0.009) * 5.2, 0, 1);
            const bin = hz => Math.round(hz * analyser.fftSize / audioContext.sampleRate);
            const band = (low, high) => {
                const slice = spectrum.subarray(bin(low), bin(high));
                return slice.reduce((sum, value) => sum + value, 0) / Math.max(1, slice.length);
            };
            const low = band(180, 850);
            const mid = band(850, 2400);
            const hiss = band(3000, 6500);
            const balance = (low - mid) / 55;
            // Fricatives keep a narrower opening even when the sound is loud.
            const narrow = clamp((hiss - low + 12) / 65, 0, 1);
            jaw *= (1 - .70 * narrow);
            round = Math.sqrt(jaw) * clamp(balance - .05, 0, .82);
            spread = Math.sqrt(jaw) * clamp(.28 - balance + .3 * narrow, 0, .80);
        }
        for (const [index, target] of [jaw, round, spread].entries()) {
            const tau = target > weights[index] ? 30 : 48;
            weights[index] += (target - weights[index]) * (1 - Math.exp(-dt / tau));
            if (Math.abs(weights[index]) < .001) weights[index] = 0;
        }
        const blinkTime = (now - nextBlink) / 170;
        weights[3] = !reducedMotion.matches && blinkTime >= 0 && blinkTime < 1
            ? Math.sin(blinkTime * Math.PI) ** 1.8 : 0;
        if (blinkTime >= 1) nextBlink = now + 2600 + Math.random() * 2800;

        const seconds = now / 1000;
        if (now >= nextGlance) {
            glanceGoal = (Math.random() - .5) * .042;
            nextGlance = now + 2300 + Math.random() * 3600;
        }
        glance += (glanceGoal - glance) * (1 - Math.exp(-dt / 480));
        attention += ((micButton.dataset.state === 'listening' ? 1 : 0) - attention) * (1 - Math.exp(-dt / 420));
        const mode = micButton.dataset.state;
        if (mode !== lastMode) {
            if (mode === 'thinking') thoughtSide = Math.random() < .5 ? -1 : 1;
            if (mode === 'speaking') nextAccent = now;
            lastMode = mode;
        }
        thinking += ((mode === 'thinking' ? 1 : 0) - thinking) * (1 - Math.exp(-dt / 380));
        // Let an accented syllable trigger one complete nod, then hold still.
        if (mode === 'speaking' && now >= nextAccent && jaw > .10 && jaw > emphasis + .045) {
            accentStart = now;
            accentStrength = .56 + .44 * Math.min(1, jaw * 1.8);
            accentSide = Math.random() < .5 ? -1 : 1;
            nextAccent = now + 900 + Math.random() * 950;
        }
        const phase = clamp((now - accentStart) / 720, 0, 1);
        const nod = accentStrength * Math.sin(Math.PI * phase) ** 2;
        const rebound = nod * Math.cos(Math.PI * phase);
        emphasis += (jaw - emphasis) * (1 - Math.exp(-dt / 230));
        const breath = Math.sin(seconds * 1.32 + .16 * Math.sin(seconds * .37));
        const pose = reducedMotion.matches ? [0, 0, 0, 0] : [
            -.017 * attention - .045 * thinking + .04 * emphasis + .085 * nod + .03 * rebound + .004 * breath,
            glance * (1 - .65 * attention) + .11 * thoughtSide * thinking + .044 * accentSide * nod,
            .009 * attention + .22 * glance - .045 * thoughtSide * thinking + .026 * accentSide * nod,
            breath
        ];
        const browLift = reducedMotion.matches ? 0 : .68 * thinking + .78 * nod;
        const scale = Math.min(devicePixelRatio || 1, 2);
        const width = Math.round(canvas.clientWidth * scale);
        const height = Math.round(canvas.clientHeight * scale);
        if (!width || !height) return;
        const state = [width, height, yaw, pitch, zoom, ...weights, ...pose, browLift];
        if (state.every((value, index) => value === lastDrawn[index])) return;
        lastDrawn = state;
        if (canvas.width !== width) canvas.width = width;
        if (canvas.height !== height) canvas.height = height;
        gl.viewport(0, 0, width, height);
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        gl.uniform4fv(weightsLocation, weights);
        gl.uniform1f(browLocation, browLift);
        gl.uniform4fv(poseLocation, pose);
        gl.uniform4f(cameraLocation, yaw, pitch, zoom * 3.65, width / height);
        gl.drawElements(gl.TRIANGLES, model.indices.length, indexType, 0);
    }

    function rotate(dx, dy) {
        yaw = clamp(yaw + dx, -.72, .72);
        pitch = clamp(pitch + dy, -.14, .14);
    }
    const pointerDistance = () => {
        const [a, b] = pointers.values();
        return Math.hypot(a.x - b.x, a.y - b.y);
    };
    canvas.addEventListener('pointerdown', event => {
        if (pointers.size === 2 || (event.pointerType === 'mouse' && event.button !== 0)) return;
        pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
        canvas.setPointerCapture(event.pointerId);
    });
    canvas.addEventListener('pointermove', event => {
        const previous = pointers.get(event.pointerId);
        if (!previous) return;
        const before = pointers.size === 2 ? pointerDistance() : 0;
        pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
        if (before) {
            zoom = clamp(zoom * pointerDistance() / before, .83, 1.55);
        } else {
            rotate((event.clientX - previous.x) * .008, (event.clientY - previous.y) * .006);
        }
    });
    for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) {
        canvas.addEventListener(event, e => pointers.delete(e.pointerId));
    }
    canvas.addEventListener('wheel', event => {
        event.preventDefault();
        zoom = clamp(zoom * Math.exp(-event.deltaY * .0016), .83, 1.55);
    }, { passive: false });
    const reset = () => { yaw = 0; pitch = 0; zoom = 1; };
    canvas.addEventListener('keydown', event => {
        const actions = {
            ArrowLeft: () => rotate(-.12, 0),
            ArrowRight: () => rotate(.12, 0),
            ArrowUp: () => rotate(0, -.08),
            ArrowDown: () => rotate(0, .08),
            '+': () => { zoom = clamp(zoom * 1.12, .83, 1.55); },
            '-': () => { zoom = clamp(zoom / 1.12, .83, 1.55); },
            Home: reset,
        };
        const action = actions[event.key];
        if (action) {
            event.preventDefault();
            action();
        }
    });
    resetButton.addEventListener('click', reset);
    resetButton.hidden = false;
    canvas.hidden = false;
    stageMessage.hidden = true;
    canvas.addEventListener('webglcontextlost', event => {
        event.preventDefault();
        stageMessage.textContent = 'The 3D view was interrupted. You can still chat below.';
        stageMessage.hidden = false;
        resetButton.hidden = true;
        canvas.hidden = true;
    });

    return {
        start() {
            if (!frame) frame = requestAnimationFrame(draw);
        },
        pause() {
            cancelAnimationFrame(frame);
            frame = 0;
            lastFrame = 0;
            weights.fill(0);
            pointers.clear();
        },
    };
}
