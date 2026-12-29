export async function remoteCanvas(context) {
  await context.addInitScript(() => {
    window.remoteUrls = [];
    window.remoteConnections = 0;
    window.remoteDisconnections = 0;
    window.Guacamole = {
      WebSocketTunnel: class {
        constructor(url) {
          window.remoteUrls.push(url);
        }
      },
      Keyboard: class {
        reset() {}
      },
      Client: class {
        constructor() {
          const canvas = document.createElement("canvas");
          this.canvas = canvas;
          this.display = {
            getElement: () => canvas,
            getWidth: () => canvas.width,
            getHeight: () => canvas.height,
            scale: (factor) => {
              canvas.style.width = `${canvas.width * factor}px`;
              canvas.style.height = `${canvas.height * factor}px`;
            },
            showCursor: () => {},
            flatten: () => canvas,
            flush: (fn) => fn(),
          };
        }
        getDisplay() {
          return this.display;
        }
        sendMouseState(state) {
          if (state.left) window.remoteClick = { x: state.x, y: state.y };
        }
        sendKeyEvent() {}
        connect(data) {
          const params = new URLSearchParams(data);
          const canvas = this.canvas;
          canvas.width = Number(params.get("width"));
          canvas.height = Number(params.get("height"));
          canvas.getContext("2d").fillRect(0, 0, canvas.width, canvas.height);
          window.remoteConnections++;
          setTimeout(() => {
            this.display.onresize?.();
            this.onstatechange?.(3);
            this.onsync?.();
          }, 0);
        }
        disconnect() {
          window.remoteDisconnections++;
        }
      },
    };
  });
}
