// Comparison viewers.
//
// Each video holds the views of two methods side by side. A viewer draws them on a canvas: the left view
// before a draggable divider and the right view after it, or only one of them over the whole canvas.

const METHODS = ["NeuS-Facto", "SSDP-Facto"];
// The kinds of videos and what they show.
const DESCRIPTIONS = {
  shading: "Shading of the extracted mesh",
  color: "Learned color field on the extracted mesh",
  normal: "Normals of the learned SDF on the extracted mesh",
};
const KINDS = Object.keys(DESCRIPTIONS);
// The rows of scene buttons, which the scenes of either dataset (15 and 18) fill without a remainder.
const ROWS = 3;

// Title case of a name: words split at "_" and between letters and digits, e.g. "big_ben" to "Big Ben".
function toTitleCase(name) {
  return name
    .replaceAll("_", " ")
    .replace(/([a-z])(\d)/g, "$1 $2")
    .replace(/\b[a-z]/g, (letter) => letter.toUpperCase());
}

function createElement(tag, properties = {}, children = []) {
  const element = Object.assign(document.createElement(tag), properties);
  element.append(...children);
  return element;
}

// Downloaded videos by URL, as promises of object URLs. A video is downloaded whole before it is played,
// so that the progress is known and the playback never stalls.
const downloads = new Map();

function download(url, report) {
  if (!downloads.has(url)) {
    const receive = async () => {
      const response = await fetch(url);
      if (!response.ok) throw new Error(`${response.status} ${response.statusText}: ${url}`);
      const size = Number(response.headers.get("Content-Length"));
      const reader = response.body.getReader();
      const chunks = [];
      let received = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        received += value.length;
        report(received / size);
      }
      return URL.createObjectURL(new Blob(chunks, { type: response.headers.get("Content-Type") }));
    };
    downloads.set(url, receive());
  }
  return downloads.get(url);
}

class Viewer {
  constructor(element) {
    const scenes = element.dataset.scenes.split(" ");
    this.dataset = element.dataset.dataset;
    this.scene = element.dataset.scene; // the scene shown first
    this.kind = KINDS[0];
    this.shown = METHODS.map(() => true);
    this.split = 0.5; // the position of the divider, as a fraction of the width
    this.visible = false;

    // NOTE: Muted inline videos may play without a user gesture.
    this.video = createElement("video", { defaultMuted: true, muted: true, loop: true, playsInline: true });
    this.canvas = createElement("canvas");
    this.context = this.canvas.getContext("2d");

    const createButton = (textContent, onclick) => createElement("button", { textContent, onclick });
    const createButtons = (names, select) =>
      new Map(names.map((name) => [name, createButton(toTitleCase(name), () => select(name))]));
    this.methodButtons = METHODS.map((method, index) => createButton(method, () => this.toggle(index)));
    this.kindButtons = createButtons(KINDS, (kind) => this.select(this.scene, kind));
    this.sceneButtons = createButtons(scenes, (scene) => this.select(scene, this.kind));

    this.description = createElement("span", { className: "description" });
    this.progress = createElement("div", { className: "progress" }, [createElement("span")]);
    this.stage = createElement("div", { className: "stage" }, [
      this.video,
      this.canvas,
      createElement("div", { className: "divider" }),
      this.progress,
      createElement("div", { className: "buttons methods" }, this.methodButtons),
      createElement("div", { className: "legend" }, [
        createElement("div", { className: "buttons kinds" }, this.kindButtons.values()),
        this.description,
      ]),
    ]);
    this.stage.style.setProperty("--split", this.split);
    const sceneGrid = createElement("div", { className: "buttons scenes" }, this.sceneButtons.values());
    sceneGrid.style.setProperty("--columns", scenes.length / ROWS);
    element.append(this.stage, sceneGrid);
    this.update();

    this.video.addEventListener("loadeddata", () => this.draw());
    this.video.addEventListener("seeked", () => this.draw());
    this.video.addEventListener("play", () => requestAnimationFrame(this.render));

    this.stage.addEventListener("pointerdown", (event) => {
      // NOTE: The buttons on the video do not move the divider, and there is no divider for a single method.
      if (event.target.closest("button") || !this.comparing) return;
      this.stage.setPointerCapture(event.pointerId);
      this.move(event);
    });
    this.stage.addEventListener("pointermove", (event) => {
      if (this.stage.hasPointerCapture(event.pointerId)) this.move(event);
    });

    // NOTE: A video is loaded only when its viewer is first seen, and plays only while seen.
    new IntersectionObserver(([entry]) => {
      this.visible = entry.isIntersecting;
      if (!this.visible) this.video.pause();
      else if (!this.url) this.load();
      else this.play();
    }).observe(this.stage);
  }

  get comparing() {
    return this.shown.every(Boolean);
  }

  select(scene, kind) {
    this.scene = scene;
    this.kind = kind;
    this.update();
    this.load();
  }

  toggle(index) {
    this.shown[index] = !this.shown[index];
    // NOTE: At least one method is shown: hiding the only one shown brings back the comparison.
    if (!this.shown.includes(true)) this.shown.fill(true);
    this.update();
    this.draw();
  }

  update() {
    this.stage.classList.toggle("comparing", this.comparing);
    this.methodButtons.forEach((button, index) => (button.ariaPressed = this.shown[index]));
    for (const [kind, button] of this.kindButtons) button.ariaPressed = kind === this.kind;
    for (const [scene, button] of this.sceneButtons) button.ariaPressed = scene === this.scene;
    this.description.textContent = DESCRIPTIONS[this.kind];
  }

  async load() {
    const url = `assets/visualizer/${this.dataset}/${this.scene}/${this.kind}.mp4`;
    this.url = url;
    // NOTE: The old video goes on, dimmed under the progress, until the first frame of the new one is drawn.
    this.stage.classList.add("loading");
    this.report(0);
    const source = await download(url, (progress) => this.url === url && this.report(progress));
    // NOTE: Another video may have been selected during the download.
    if (this.url !== url) return;

    // NOTE: All the videos follow the same camera path, so the new one starts where the old one is.
    const time = this.video.currentTime;
    const restore = () => (this.video.currentTime = time);
    this.video.src = source;
    this.video.addEventListener("loadedmetadata", restore, { once: true });
    this.video.addEventListener("loadeddata", () => this.stage.classList.remove("loading"), { once: true });
    if (this.visible) this.play();
  }

  report(progress) {
    this.progress.style.setProperty("--progress", progress);
    this.progress.firstChild.textContent = `${Math.round(progress * 100)}%`;
  }

  play() {
    // NOTE: A play request is aborted if another video is selected before it starts, which is expected.
    this.video.play().catch(() => {});
  }

  move(event) {
    const rect = this.stage.getBoundingClientRect();
    this.split = Math.min(Math.max((event.clientX - rect.left) / rect.width, 0), 1);
    this.stage.style.setProperty("--split", this.split);
    this.draw();
  }

  render = () => {
    this.draw();
    if (!this.video.paused) requestAnimationFrame(this.render);
  };

  draw() {
    if (this.video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return;
    const height = this.video.videoHeight;
    const width = this.video.videoWidth / METHODS.length; // of a view
    // NOTE: The canvas is resized only when needed, since resizing clears it.
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
    }
    // The left view is drawn before the boundary and the right view after it, and a single view takes
    // the whole canvas: the boundary is then at the right end for the left view, and at the left end otherwise.
    const split = this.comparing ? this.split : this.shown[0] ? 1 : 0;
    const boundary = Math.round(split * width);
    const drawView = (index, left, right) => {
      const [x, w] = [left, right - left];
      this.context.drawImage(this.video, index * width + x, 0, w, height, x, 0, w, height);
    };
    if (boundary > 0) drawView(0, 0, boundary);
    if (boundary < width) drawView(1, boundary, width);
  }
}

document.querySelectorAll(".viewer").forEach((element) => new Viewer(element));
