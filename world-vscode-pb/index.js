var __defProp = Object.defineProperty;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __esm = (fn, res, err) => function __init() {
  if (err) throw err[0];
  try {
    return fn && (res = (0, fn[__getOwnPropNames(fn)[0]])(fn = 0)), res;
  } catch (e) {
    throw err = [e], e;
  }
};
var __export = (target, all) => {
  for (var name3 in all)
    __defProp(target, name3, { get: all[name3], enumerable: true });
};

// ../browser-frame.js
function noVncSocketUrl(address) {
  let url;
  try {
    url = new URL(address);
  } catch {
    return null;
  }
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.hash || !/^(?:[a-z0-9.-]+|\[[a-f0-9:.]+\])$/i.test(url.hostname) || !(url.pathname === "/vnc.html" || url.port === "6080" && url.pathname === "/") || !url.searchParams.get("token") || [...url.searchParams].length !== 1) return null;
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  url.pathname = "/websockify";
  return url;
}
var MAX_TABS, MAX_ADDRESS_LENGTH, HOME_TAB, FAILURE_TEXT, NOVNC_RELAY_PATH;
var init_browser_frame = __esm({
  "../browser-frame.js"() {
    MAX_TABS = 8;
    MAX_ADDRESS_LENGTH = 16 * 1024;
    HOME_TAB = Object.freeze({ url: "", title: "\u65B0\u6807\u7B7E\u9875" });
    FAILURE_TEXT = Object.freeze({
      empty: "\u8BF7\u8F93\u5165\u7F51\u5740",
      invalid: "\u7F51\u5740\u683C\u5F0F\u4E0D\u6B63\u786E\u6216\u8FC7\u957F",
      protocol: "\u5185\u7F6E\u6D4F\u89C8\u5668\u53EA\u652F\u6301 http / https \u7F51\u5740",
      credentials: "\u7F51\u5740\u4E0D\u80FD\u5305\u542B\u7528\u6237\u540D\u6216\u5BC6\u7801",
      "application-origin": "\u4E0D\u80FD\u6253\u5F00 DSH \u81EA\u8EAB\u7684\u670D\u52A1\u5730\u5740",
      "tab-limit": `\u6700\u591A\u53EA\u80FD\u6253\u5F00 ${MAX_TABS} \u4E2A\u6807\u7B7E\uFF0C\u8BF7\u5148\u5173\u95ED\u4E00\u4E2A`,
      "bridge-failed": "\u65E0\u6CD5\u7533\u8BF7\u7F51\u9875\u5BB9\u5668\uFF0C\u5DF2\u5207\u6362\u5230\u517C\u5BB9\u6A21\u5F0F",
      "load-failed": "\u7F51\u9875\u52A0\u8F7D\u5931\u8D25"
    });
    NOVNC_RELAY_PATH = "/api/world-novnc/socket";
  }
});

// liunx/world/pb-wine.js
var pb_wine_exports = {};
__export(pb_wine_exports, {
  spawnWineRun: () => spawnWineRun,
  viewerUrlFor: () => viewerUrlFor
});
import { dirname, isAbsolute, join as join2, win32 } from "node:path";
async function winePaths(subprocess, options, env, paths) {
  const converter = subprocess.spawn({ ...options, argv: [env.WORLD_PB_WINEPATH || "winepath", "-w", ...paths] });
  const outcome = await converter.done;
  const { text, lossy } = converter.collected.stdout.readFrom(0);
  const mapped = text.replace(/\r?\n$/, "").split(/\r?\n/);
  if (outcome.exitCode !== 0 || outcome.signal || lossy || mapped.length !== paths.length || mapped.some((p) => !win32.isAbsolute(p)))
    throw new Error("winepath \u65E0\u6CD5\u6620\u5C04 PB \u5DE5\u7A0B\u6216\u8FD0\u884C\u76EE\u5F55\uFF0C\u8BF7\u68C0\u67E5 WINEPREFIX \u53CA\u5176\u9A71\u52A8\u5668\u6620\u5C04\u3002");
  return mapped;
}
function viewerUrlFor(env) {
  const url = env.WORLD_PB_NOVNC_URL;
  if (!noVncSocketUrl(url)) throw new Error("\u8BF7\u5728 Linux DSH \u670D\u52A1\u73AF\u5883\u4E2D\u914D\u7F6E WORLD_PB_NOVNC_URL\uFF08\u5E26 token \u7684 noVNC \u5730\u5740\uFF09\u3002");
  if (!env.DISPLAY) throw new Error("\u8BF7\u5C06 Linux DSH \u670D\u52A1\u7684 DISPLAY \u6307\u5411 noVNC \u6B63\u5728\u5171\u4EAB\u7684\u684C\u9762\u3002");
  return url;
}
async function spawnWineRun({ subprocess, options, env, interpreter, native, project, args, roots, workerPath: workerPath2, pbtArgs: pbtArgs2, job }) {
  const wineOptions = { ...options, env: {
    DISPLAY: env.DISPLAY,
    WINEPREFIX: env.WINEPREFIX,
    XAUTHORITY: env.XAUTHORITY,
    WORLD_PB_NOVNC_URL: void 0
  } };
  const map = (paths) => winePaths(subprocess, wineOptions, env, paths);
  const argv = [env.WORLD_PB_WINE || "wine", join2(dirname(workerPath2), "liunx/world/vendor/pb-run-job.exe")];
  if (project.kind === "exe" || native) {
    const [exe, target] = await map(native ? [native, project.pbtPath] : [project.pbtPath]);
    argv.push(exe, ...native ? pbtArgs2(target, project.pbVersion) : []);
  } else {
    const [python, worker, target, ...dirs] = await map([interpreter, workerPath2, project.pbtPath, ...roots.filter((p) => p && isAbsolute(p))]);
    argv.push(python, "-I", "-B", "-u", worker, ...dirs.flatMap((p) => ["--temp-root", p]), args[0], target, ...args.slice(2));
  }
  options.signal.throwIfAborted();
  const handle = subprocess.spawn({ ...wineOptions, argv, stdio: { ...options.stdio, stdin: "pipe" } });
  handle.stdin.on("error", () => {
  });
  job.stop = () => {
    job.stopRequested = true;
    if (!handle.stdin.writableEnded) handle.stdin.end();
  };
  return handle;
}
var init_pb_wine = __esm({
  "liunx/world/pb-wine.js"() {
    init_browser_frame();
  }
});

// runtime-api-host.js
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { gunzip } from "node:zlib";
import { promisify } from "node:util";

// runtime-api/versions.json
var versions_default = {
  "50": "63b3f2fb036f111b2c46c7ab5bae14eaed601170edd4ce63647fe96c7ca48dd7",
  "60": "4ce11d3b9e76720ec1ac319d5141adf335eadef92bdb17a001c8024fd6d19c7f",
  "70": "07afe2654e5674b084991c45cb6ae4692cd9b6eba871a9445dfe27d44fbe7a49",
  "80": "efd11f90c2ad3852c053505e0a717a958f98da8020bf9f21b98640e3becbc872",
  "90": "9ea7829b4820fb715ee4cfb4a12b6c3aa25a485b9ed44595b3342d4494ea4cd7",
  "100": "1de69d9e691c99b6921636cea67c60a44cf89139da75c3d2dead4b08bd597047",
  "105": "36c39cd7134f02b0c6fbdbece7cfb5f1f980a4ba372433b28ee17d652c533665",
  "110": "3dc611230880a36f3d10a62536f34393317085f24e75d8fa6076d52cf27b7229",
  "115": "73037cd85998af0d9b6029b7270016b26b759400a0ba9ef223ad2e72be1b78cc",
  "120": "c9af5585c3c382a2ef44d518204b6bd69217b740c76f05af62d3d48d6ec8c3cc",
  "125": "b9bc1808ffc62550e72d437cb7f53d3aef4cab4ea093b85257805fb140d9b38a",
  "126": "7616c984c590084fc14cb76e3c465a8bcc339646caa1b07e7b74c5255e934515",
  "150": "f40a775d03be317fa3eef04ba32eb6da2fd863b7e59ab00cd1358267176af264",
  "170": "6f9202fcb349b4da5b71f838de3abf25fd199e5f4158165352e3a36cd784a330",
  "180": "2a8f9c4e4c6014ecf32e696dbaff49d56bb3716afcd3e16500d9de807f0fc1e6",
  "190": "1354daa0a74eeb26afce6ff9aac6b09705c91d73cdf71ac0a6ecf8e61da48d1c",
  "210": "271239c553d057bd1fc95ce747066d3d58b6f7044f070bf2e7ea60356c5b0ea0",
  "220": "6360ceb0811bd96bf77fe75424eda0ad917ae696770aea9f802829cd3b073adc",
  "250": "0f185ad2cade6ce4e3bc77a5f9b1869fd02b8088ea73461ad98c2add29b2db5f"
};

// runtime-api-host.js
var unpack = promisify(gunzip);
function runtimeApiService() {
  const catalogs = /* @__PURE__ */ new Map();
  return { async call(_, { version, revision }) {
    if (!Number.isInteger(version) || !Object.hasOwn(versions_default, version)) throw Error("\u6B64 PBVM \u7248\u672C\u672A\u968F\u63D2\u4EF6\u63D0\u4F9B\u7CFB\u7EDF\u58F0\u660E\u3002");
    if (revision !== versions_default[version]) throw Error("\u7CFB\u7EDF\u58F0\u660E\u5DF2\u66F4\u65B0\uFF0C\u8BF7\u91CD\u65B0\u52A0\u8F7D World\u3002");
    if (!catalogs.has(version)) {
      const task = readFile(new URL(`./runtime-api/${version}.json.gz`, import.meta.url)).then(unpack).then((raw) => {
        if (createHash("sha256").update(raw).digest("hex") !== revision) throw Error("PBVM \u7CFB\u7EDF\u58F0\u660E\u6821\u9A8C\u5931\u8D25\u3002");
        return JSON.parse(raw);
      }).catch((error) => {
        catalogs.delete(version);
        throw error;
      });
      catalogs.set(version, task);
    }
    return catalogs.get(version);
  } };
}

// novnc-relay.js
init_browser_frame();
import { request } from "node:http";
import { createHash as createHash2 } from "node:crypto";
function createNoVncRelay(configuredUrl, connection) {
  const target = noVncSocketUrl(configuredUrl);
  const selector = target?.protocol === "ws:" && "world." + createHash2("sha256").update(target.href).digest("hex");
  if (selector) target.protocol = "http:";
  const sessions = /* @__PURE__ */ new Set();
  return {
    path: NOVNC_RELAY_PATH,
    auth: "required",
    handler(req, socket, head, peer) {
      socket.on("error", () => {
      });
      const refuse = (status) => socket.end(`HTTP/1.1 ${status}\r
Connection: close\r
Content-Length: 0\r
\r
`);
      let origin;
      try {
        origin = new URL(req.headers.origin);
      } catch {
        return refuse("403 Forbidden");
      }
      const offers = String(req.headers["sec-websocket-protocol"] || "").split(",").map((p) => p.trim());
      if (!["https:", "http:"].includes(origin.protocol) || origin.origin !== req.headers.origin || origin.host !== req.headers.host || req.url !== NOVNC_RELAY_PATH || !selector || !offers.includes(selector)) return refuse("403 Forbidden");
      const key4 = req.headers["sec-websocket-key"];
      if (req.method !== "GET" || req.headers.upgrade?.toLowerCase() !== "websocket" || req.headers["sec-websocket-version"] !== "13" || !/^[a-zA-Z0-9+/]{22}==$/.test(key4 || "") || !offers.includes("binary")) return refuse("400 Bad Request");
      if (sessions.size >= 16) return refuse("503 Service Unavailable");
      if (peer === void 0 && typeof connection?.admitConnection === "function") {
        const admission = connection.admitConnection(req);
        if ("rejection" in admission) {
          const status = { 401: "401 Unauthorized", 409: "409 Conflict" }[admission.rejection];
          return refuse(status || "403 Forbidden");
        }
        if (socket.destroyed || admission.peer?.principal?.kind !== "owner") {
          void admission.release().catch(() => {
          });
          return refuse("403 Forbidden");
        }
        socket.once("close", () => {
          void admission.release().catch(() => {
          });
        });
        peer = admission.peer;
      }
      if (peer?.principal?.kind !== "owner") return refuse("403 Forbidden");
      const upstream = request(target, { headers: {
        Connection: "Upgrade",
        Upgrade: "websocket",
        Origin: target.origin,
        "Sec-WebSocket-Key": key4,
        "Sec-WebSocket-Version": "13",
        "Sec-WebSocket-Protocol": "binary"
      } });
      let remote;
      const close = () => {
        sessions.delete(close);
        clearTimeout(timer);
        upstream.destroy();
        remote?.destroy();
        socket.destroy();
      };
      const timer = setTimeout(close, 1e4);
      timer.unref();
      sessions.add(close);
      socket.once("close", close);
      socket.once("error", close);
      upstream.once("error", close);
      upstream.once("response", (res) => {
        res.destroy();
        close();
      });
      upstream.once("upgrade", (res, stream, initial) => {
        remote = stream;
        clearTimeout(timer);
        const accept = createHash2("sha1").update(key4 + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").digest("base64");
        if (socket.destroyed || res.statusCode !== 101 || res.headers["sec-websocket-accept"] !== accept || res.headers["sec-websocket-protocol"] !== "binary" || res.headers["sec-websocket-extensions"]) return close();
        remote.once("error", close);
        remote.once("close", close);
        socket.write(`HTTP/1.1 101 Switching Protocols\r
Connection: Upgrade\r
Upgrade: websocket\r
Sec-WebSocket-Accept: ${accept}\r
Sec-WebSocket-Protocol: binary\r
\r
`);
        if (initial.length) socket.write(initial);
        if (head.length) remote.write(head);
        remote.pipe(socket);
        socket.pipe(remote);
      });
      upstream.end();
    },
    dispose() {
      for (const close of sessions) close();
    }
  };
}

// baseline-host.js
import { createHash as createHash3, randomUUID as randomUUID2 } from "node:crypto";
import { open, readFile as readFile2, writeFile, readdir, stat, statfs, mkdir, mkdtemp, cp, rm, rename } from "node:fs/promises";
import { basename as basename2, dirname as dirname3, isAbsolute as isAbsolute3, join as join4, resolve as resolve2 } from "node:path";
import { homedir } from "node:os";
import { execFile } from "node:child_process";
import { promisify as promisify2 } from "node:util";

// ../node_modules/diff/libesm/diff/base.js
var Diff = class {
  diff(oldStr, newStr, options = {}) {
    let callback;
    if (typeof options === "function") {
      callback = options;
      options = {};
    } else if ("callback" in options) {
      callback = options.callback;
    }
    const oldString = this.castInput(oldStr, options);
    const newString = this.castInput(newStr, options);
    const oldTokens = this.removeEmpty(this.tokenize(oldString, options));
    const newTokens = this.removeEmpty(this.tokenize(newString, options));
    return this.diffWithOptionsObj(oldTokens, newTokens, options, callback);
  }
  diffWithOptionsObj(oldTokens, newTokens, options, callback) {
    var _a;
    const done = (value) => {
      value = this.postProcess(value, options);
      if (callback) {
        setTimeout(function() {
          callback(value);
        }, 0);
        return void 0;
      } else {
        return value;
      }
    };
    const newLen = newTokens.length, oldLen = oldTokens.length;
    let editLength = 1;
    let maxEditLength = newLen + oldLen;
    if (options.maxEditLength != null) {
      maxEditLength = Math.min(maxEditLength, options.maxEditLength);
    }
    const maxExecutionTime = (_a = options.timeout) !== null && _a !== void 0 ? _a : Infinity;
    const abortAfterTimestamp = Date.now() + maxExecutionTime;
    const bestPath = [{ oldPos: -1, lastComponent: void 0 }];
    let newPos = this.extractCommon(bestPath[0], newTokens, oldTokens, 0, options);
    if (bestPath[0].oldPos + 1 >= oldLen && newPos + 1 >= newLen) {
      return done(this.buildValues(bestPath[0].lastComponent, newTokens, oldTokens));
    }
    let minDiagonalToConsider = -Infinity, maxDiagonalToConsider = Infinity;
    const execEditLength = () => {
      for (let diagonalPath = Math.max(minDiagonalToConsider, -editLength); diagonalPath <= Math.min(maxDiagonalToConsider, editLength); diagonalPath += 2) {
        let basePath;
        const removePath = bestPath[diagonalPath - 1], addPath = bestPath[diagonalPath + 1];
        if (removePath) {
          bestPath[diagonalPath - 1] = void 0;
        }
        let canAdd = false;
        if (addPath) {
          const addPathNewPos = addPath.oldPos - diagonalPath;
          canAdd = addPath && 0 <= addPathNewPos && addPathNewPos < newLen;
        }
        const canRemove = removePath && removePath.oldPos + 1 < oldLen;
        if (!canAdd && !canRemove) {
          bestPath[diagonalPath] = void 0;
          continue;
        }
        if (!canRemove || canAdd && removePath.oldPos < addPath.oldPos) {
          basePath = this.addToPath(addPath, true, false, 0, options);
        } else {
          basePath = this.addToPath(removePath, false, true, 1, options);
        }
        newPos = this.extractCommon(basePath, newTokens, oldTokens, diagonalPath, options);
        if (basePath.oldPos + 1 >= oldLen && newPos + 1 >= newLen) {
          return done(this.buildValues(basePath.lastComponent, newTokens, oldTokens)) || true;
        } else {
          bestPath[diagonalPath] = basePath;
          if (basePath.oldPos + 1 >= oldLen) {
            maxDiagonalToConsider = Math.min(maxDiagonalToConsider, diagonalPath - 1);
          }
          if (newPos + 1 >= newLen) {
            minDiagonalToConsider = Math.max(minDiagonalToConsider, diagonalPath + 1);
          }
        }
      }
      editLength++;
    };
    if (callback) {
      (function exec4() {
        setTimeout(function() {
          if (editLength > maxEditLength || Date.now() > abortAfterTimestamp) {
            return callback(void 0);
          }
          if (!execEditLength()) {
            exec4();
          }
        }, 0);
      })();
    } else {
      while (editLength <= maxEditLength && Date.now() <= abortAfterTimestamp) {
        const ret = execEditLength();
        if (ret) {
          return ret;
        }
      }
    }
  }
  addToPath(path, added, removed, oldPosInc, options) {
    const last = path.lastComponent;
    if (last && !options.oneChangePerToken && last.added === added && last.removed === removed) {
      return {
        oldPos: path.oldPos + oldPosInc,
        lastComponent: { count: last.count + 1, added, removed, previousComponent: last.previousComponent }
      };
    } else {
      return {
        oldPos: path.oldPos + oldPosInc,
        lastComponent: { count: 1, added, removed, previousComponent: last }
      };
    }
  }
  extractCommon(basePath, newTokens, oldTokens, diagonalPath, options) {
    const newLen = newTokens.length, oldLen = oldTokens.length;
    let oldPos = basePath.oldPos, newPos = oldPos - diagonalPath, commonCount = 0;
    while (newPos + 1 < newLen && oldPos + 1 < oldLen && this.equals(oldTokens[oldPos + 1], newTokens[newPos + 1], options)) {
      newPos++;
      oldPos++;
      commonCount++;
      if (options.oneChangePerToken) {
        basePath.lastComponent = { count: 1, previousComponent: basePath.lastComponent, added: false, removed: false };
      }
    }
    if (commonCount && !options.oneChangePerToken) {
      basePath.lastComponent = { count: commonCount, previousComponent: basePath.lastComponent, added: false, removed: false };
    }
    basePath.oldPos = oldPos;
    return newPos;
  }
  equals(left, right, options) {
    if (options.comparator) {
      return options.comparator(left, right);
    } else {
      return left === right || !!options.ignoreCase && left.toLowerCase() === right.toLowerCase();
    }
  }
  removeEmpty(array) {
    const ret = [];
    for (let i = 0; i < array.length; i++) {
      if (array[i]) {
        ret.push(array[i]);
      }
    }
    return ret;
  }
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  castInput(value, options) {
    return value;
  }
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  tokenize(value, options) {
    return Array.from(value);
  }
  join(chars) {
    return chars.join("");
  }
  postProcess(changeObjects, options) {
    return changeObjects;
  }
  get useLongestToken() {
    return false;
  }
  buildValues(lastComponent, newTokens, oldTokens) {
    const components = [];
    let nextComponent;
    while (lastComponent) {
      components.push(lastComponent);
      nextComponent = lastComponent.previousComponent;
      delete lastComponent.previousComponent;
      lastComponent = nextComponent;
    }
    components.reverse();
    const componentLen = components.length;
    let componentPos = 0, newPos = 0, oldPos = 0;
    for (; componentPos < componentLen; componentPos++) {
      const component = components[componentPos];
      if (!component.removed) {
        if (!component.added && this.useLongestToken) {
          let value = newTokens.slice(newPos, newPos + component.count);
          value = value.map(function(value2, i) {
            const oldValue = oldTokens[oldPos + i];
            return oldValue.length > value2.length ? oldValue : value2;
          });
          component.value = this.join(value);
        } else {
          component.value = this.join(newTokens.slice(newPos, newPos + component.count));
        }
        newPos += component.count;
        if (!component.added) {
          oldPos += component.count;
        }
      } else {
        component.value = this.join(oldTokens.slice(oldPos, oldPos + component.count));
        oldPos += component.count;
      }
    }
    return components;
  }
};

// ../node_modules/diff/libesm/diff/line.js
var LineDiff = class extends Diff {
  constructor() {
    super(...arguments);
    this.tokenize = tokenize;
  }
  equals(left, right, options) {
    if (options.ignoreWhitespace) {
      if (!options.newlineIsToken || !left.includes("\n")) {
        left = left.trim();
      }
      if (!options.newlineIsToken || !right.includes("\n")) {
        right = right.trim();
      }
    } else if (options.ignoreNewlineAtEof && !options.newlineIsToken) {
      if (left.endsWith("\n")) {
        left = left.slice(0, -1);
      }
      if (right.endsWith("\n")) {
        right = right.slice(0, -1);
      }
    }
    return super.equals(left, right, options);
  }
};
var lineDiff = new LineDiff();
function diffLines(oldStr, newStr, options) {
  return lineDiff.diff(oldStr, newStr, options);
}
function tokenize(value, options) {
  if (options.stripTrailingCr) {
    value = value.replace(/\r\n/g, "\n");
  }
  const retLines = [], linesAndNewlines = value.split(/(\n|\r\n)/);
  if (!linesAndNewlines[linesAndNewlines.length - 1]) {
    linesAndNewlines.pop();
  }
  for (let i = 0; i < linesAndNewlines.length; i++) {
    const line = linesAndNewlines[i];
    if (i % 2 && !options.newlineIsToken) {
      retLines[retLines.length - 1] += line;
    } else {
      retLines.push(line);
    }
  }
  return retLines;
}

// ../node_modules/diff/libesm/patch/create.js
var INCLUDE_HEADERS = {
  includeIndex: true,
  includeUnderline: true,
  includeFileHeaders: true
};
function structuredPatch(oldFileName, newFileName, oldStr, newStr, oldHeader, newHeader, options) {
  let optionsObj;
  if (!options) {
    optionsObj = {};
  } else if (typeof options === "function") {
    optionsObj = { callback: options };
  } else {
    optionsObj = options;
  }
  if (typeof optionsObj.context === "undefined") {
    optionsObj.context = 4;
  }
  const context = optionsObj.context;
  if (optionsObj.newlineIsToken) {
    throw new Error("newlineIsToken may not be used with patch-generation functions, only with diffing functions");
  }
  if (!optionsObj.callback) {
    return diffLinesResultToPatch(diffLines(oldStr, newStr, optionsObj));
  } else {
    const { callback } = optionsObj;
    diffLines(oldStr, newStr, Object.assign(Object.assign({}, optionsObj), { callback: (diff) => {
      const patch = diffLinesResultToPatch(diff);
      callback(patch);
    } }));
  }
  function diffLinesResultToPatch(diff) {
    if (!diff) {
      return;
    }
    diff.push({ value: "", lines: [] });
    function contextLines(lines) {
      return lines.map(function(entry) {
        return " " + entry;
      });
    }
    const hunks = [];
    let oldRangeStart = 0, newRangeStart = 0, curRange = [], oldLine = 1, newLine = 1;
    for (let i = 0; i < diff.length; i++) {
      const current2 = diff[i], lines = current2.lines || splitLines(current2.value);
      current2.lines = lines;
      if (current2.added || current2.removed) {
        if (!oldRangeStart) {
          const prev = diff[i - 1];
          oldRangeStart = oldLine;
          newRangeStart = newLine;
          if (prev) {
            curRange = context > 0 ? contextLines(prev.lines.slice(-context)) : [];
            oldRangeStart -= curRange.length;
            newRangeStart -= curRange.length;
          }
        }
        for (const line of lines) {
          curRange.push((current2.added ? "+" : "-") + line);
        }
        if (current2.added) {
          newLine += lines.length;
        } else {
          oldLine += lines.length;
        }
      } else {
        if (oldRangeStart) {
          if (lines.length <= context * 2 && i < diff.length - 2) {
            for (const line of contextLines(lines)) {
              curRange.push(line);
            }
          } else {
            const contextSize = Math.min(lines.length, context);
            for (const line of contextLines(lines.slice(0, contextSize))) {
              curRange.push(line);
            }
            const hunk = {
              oldStart: oldRangeStart,
              oldLines: oldLine - oldRangeStart + contextSize,
              newStart: newRangeStart,
              newLines: newLine - newRangeStart + contextSize,
              lines: curRange
            };
            hunks.push(hunk);
            oldRangeStart = 0;
            newRangeStart = 0;
            curRange = [];
          }
        }
        oldLine += lines.length;
        newLine += lines.length;
      }
    }
    for (const hunk of hunks) {
      for (let i = 0; i < hunk.lines.length; i++) {
        if (hunk.lines[i].endsWith("\n")) {
          hunk.lines[i] = hunk.lines[i].slice(0, -1);
        } else {
          hunk.lines.splice(i + 1, 0, "\\ No newline at end of file");
          i++;
        }
      }
    }
    return {
      oldFileName,
      newFileName,
      oldHeader,
      newHeader,
      hunks
    };
  }
}
function formatPatch(patch, headerOptions) {
  if (!headerOptions) {
    headerOptions = INCLUDE_HEADERS;
  }
  if (Array.isArray(patch)) {
    if (patch.length > 1 && !headerOptions.includeFileHeaders) {
      throw new Error("Cannot omit file headers on a multi-file patch. (The result would be unparseable; how would a tool trying to apply the patch know which changes are to which file?)");
    }
    return patch.map((p) => formatPatch(p, headerOptions)).join("\n");
  }
  const ret = [];
  if (headerOptions.includeIndex && patch.oldFileName == patch.newFileName) {
    ret.push("Index: " + patch.oldFileName);
  }
  if (headerOptions.includeUnderline) {
    ret.push("===================================================================");
  }
  if (headerOptions.includeFileHeaders) {
    ret.push("--- " + patch.oldFileName + (typeof patch.oldHeader === "undefined" ? "" : "	" + patch.oldHeader));
    ret.push("+++ " + patch.newFileName + (typeof patch.newHeader === "undefined" ? "" : "	" + patch.newHeader));
  }
  for (let i = 0; i < patch.hunks.length; i++) {
    const hunk = patch.hunks[i];
    if (hunk.oldLines === 0) {
      hunk.oldStart -= 1;
    }
    if (hunk.newLines === 0) {
      hunk.newStart -= 1;
    }
    ret.push("@@ -" + hunk.oldStart + "," + hunk.oldLines + " +" + hunk.newStart + "," + hunk.newLines + " @@");
    for (const line of hunk.lines) {
      ret.push(line);
    }
  }
  return ret.join("\n") + "\n";
}
function createTwoFilesPatch(oldFileName, newFileName, oldStr, newStr, oldHeader, newHeader, options) {
  if (typeof options === "function") {
    options = { callback: options };
  }
  if (!(options === null || options === void 0 ? void 0 : options.callback)) {
    const patchObj = structuredPatch(oldFileName, newFileName, oldStr, newStr, oldHeader, newHeader, options);
    if (!patchObj) {
      return;
    }
    return formatPatch(patchObj, options === null || options === void 0 ? void 0 : options.headerOptions);
  } else {
    const { callback } = options;
    structuredPatch(oldFileName, newFileName, oldStr, newStr, oldHeader, newHeader, Object.assign(Object.assign({}, options), { callback: (patchObj) => {
      if (!patchObj) {
        callback(void 0);
      } else {
        callback(formatPatch(patchObj, options.headerOptions));
      }
    } }));
  }
}
function splitLines(text) {
  const hasTrailingNl = text.endsWith("\n");
  const result = text.split("\n").map((line) => line + "\n");
  if (hasTrailingNl) {
    result.pop();
  } else {
    result.push(result.pop().slice(0, -1));
  }
  return result;
}

// ../../pbnpm/pbl.js
var sourceName = (name3) => /^[^\\/:\x00]+\.sr[adfmqsuwpjx]$/iu.test(name3);
async function openLibrary(io, target, config, signal) {
  const snapshot = io.snapshot;
  const fail = (message, code = "FS_IO_ERROR") => {
    throw new config.FsError(`${target.displayPath}: ${message}`, code);
  };
  const info2 = await io.stat(target, signal);
  if (!info2) fail("PBL not found", "FS_NOT_FOUND");
  if (info2.type !== "file" || info2.size === void 0) fail("PBL must be a regular file with a known byte size");
  if (snapshot && (!Buffer.isBuffer(snapshot) || snapshot.length !== info2.size)) fail("invalid PBL snapshot");
  const read = async (offset, length) => {
    if (signal?.aborted) fail("PBL operation aborted", "FS_ABORTED");
    if (offset < 0 || length < 0 || offset + length > info2.size) fail(`invalid PBL byte range ${offset}+${length}`);
    if (snapshot) return snapshot.subarray(offset, offset + length);
    const data = Buffer.from(await io.readByteRange(target, { offset, length }, signal));
    if (data.length !== length) fail("PBL changed or was truncated during reading", "FS_STALE_VERSION");
    return data;
  };
  if (info2.size < 1028 || (await read(0, 4)).toString("ascii") !== "HDR*") fail("missing PBL HDR* header");
  const unicode = (await read(512, 4)).toString("ascii") !== "FRE*";
  const isDat = 710164804;
  const decoder2 = new TextDecoder(unicode ? "utf-16le" : "gbk", { fatal: true });
  const pending = [unicode ? 1536 : 1024];
  const visited = /* @__PURE__ */ new Set();
  const entries = /* @__PURE__ */ new Map();
  let indexed = 0;
  while (pending.length) {
    const position = pending.pop();
    if (visited.has(position)) continue;
    if (visited.size >= config.maxIndexNodes) fail("PBL index exceeds maxIndexNodes", "FS_TOO_LARGE");
    visited.add(position);
    const node = await read(position, Math.min(3072, info2.size - position));
    if (node.length < 32) fail("truncated NOD* index");
    if (node.toString("ascii", 0, 4) !== "NOD*") fail(`missing NOD* at ${position}`);
    for (const offset2 of [4, 12]) {
      const child = node.readUInt32LE(offset2);
      if (child !== 0) pending.push(child);
    }
    const count = node.readUInt16LE(20);
    const header = unicode ? 28 : 24;
    let offset = 32;
    for (let i = 0; i < count; i++) {
      if (++indexed > config.maxEntries) fail("PBL index exceeds maxEntries", "FS_TOO_LARGE");
      if (offset + header > node.length || node.toString("ascii", offset, offset + 4) !== "ENT*") fail("invalid ENT* index");
      const length = node.readUInt16LE(offset + header - 2);
      if (offset + header + length > node.length) fail("truncated entry name");
      const name3 = decoder2.decode(node.subarray(offset + header, offset + header + length)).split("\0")[0];
      if (sourceName(name3)) {
        const key4 = name3.toLowerCase();
        if (entries.has(key4)) fail(`duplicate source entry ${name3}`);
        entries.set(key4, {
          name: name3,
          modifiedAt: node.readUInt32LE(offset + (unicode ? 20 : 16)) * 1e3,
          block: node.readUInt32LE(offset + (unicode ? 12 : 8)),
          size: node.readUInt32LE(offset + (unicode ? 16 : 12)),
          comment: node.readUInt16LE(offset + (unicode ? 24 : 20))
        });
      }
      offset += header + length;
    }
  }
  if ((await io.stat(target, signal))?.version !== info2.version) fail("PBL changed during indexing", "FS_STALE_VERSION");
  return {
    version: info2.version,
    entries,
    encoding: unicode ? "utf-16le" : "gbk",
    async source(entry, format) {
      if (signal?.aborted) fail("PBL operation aborted", "FS_ABORTED");
      if (entry.size > config.maxSourceBytes) fail(`${entry.name} exceeds maxSourceBytes`, "FS_TOO_LARGE");
      if (entry.comment > entry.size) fail(`invalid comment length for ${entry.name}`);
      const blocks = /* @__PURE__ */ new Set();
      const chunks = snapshot ? null : [];
      const body = snapshot ? Buffer.allocUnsafe(entry.size) : null;
      let position = entry.block;
      let total = 0;
      while (position !== 0) {
        if (blocks.has(position)) fail(`cyclic DAT* chain for ${entry.name}`);
        blocks.add(position);
        if (snapshot && position + 10 > snapshot.length) fail(`truncated DAT* for ${entry.name}`);
        const header = snapshot ?? await read(position, 10);
        const offset = snapshot ? position : 0;
        if (header.readUInt32LE(offset) !== isDat) fail(`invalid DAT* for ${entry.name}`);
        const length = header.readUInt16LE(offset + 8);
        if (length > 502 || total + length > entry.size) fail(`invalid DAT* size for ${entry.name}`);
        if (snapshot) {
          if (position + 10 + length > snapshot.length) fail(`truncated DAT* for ${entry.name}`);
          snapshot.copy(body, total, position + 10, position + 10 + length);
        } else chunks.push(await read(position + 10, length));
        total += length;
        position = header.readUInt32LE(offset + 4);
      }
      if (total !== entry.size) fail(`truncated source ${entry.name}`);
      const raw = (body ?? Buffer.concat(chunks, total)).subarray(entry.comment);
      if (format === "raw" && snapshot) return raw;
      let text = decoder2.decode(raw);
      if (text.endsWith("\0")) text = text.replace(/\0+$/u, "");
      if (text.includes("\0")) fail(`${entry.name} contains NUL bytes`, "FS_NOT_TEXT");
      const utf8Bytes = Buffer.byteLength(text, "utf8");
      if (utf8Bytes > config.maxSourceBytes) fail(`${entry.name} exceeds UTF-8 maxSourceBytes`, "FS_TOO_LARGE");
      if (!snapshot && (await io.stat(target, signal))?.version !== info2.version) fail("PBL changed during reading", "FS_STALE_VERSION");
      return text;
    }
  };
}

// ../vscode-gbk.js
var gbkCodes;
function encodeGbk(text) {
  if (!gbkCodes) {
    gbkCodes = /* @__PURE__ */ new Map([["\u20AC", 128]]);
    const pair = Buffer.alloc(2), table = new TextDecoder("gbk");
    for (let hi = 129; hi <= 254; hi++) for (let lo = 64; lo <= 254; lo++) {
      if (lo === 127) continue;
      pair[0] = hi;
      pair[1] = lo;
      const char = table.decode(pair);
      if (char.length === 1 && char !== "\uFFFD" && !gbkCodes.has(char)) gbkCodes.set(char, hi << 8 | lo);
    }
  }
  const bytes = Buffer.allocUnsafe(text.length * 2);
  let n = 0;
  for (const char of text) {
    const code = char.charCodeAt(0) <= 127 ? char.charCodeAt(0) : gbkCodes.get(char);
    if (code === void 0) throw new Error(`\u6E90\u7801\u5305\u542B GBK \u65E0\u6CD5\u8868\u793A\u7684\u5B57\u7B26 ${char} (U+${char.codePointAt(0).toString(16).toUpperCase()})\u3002`);
    if (code > 255) bytes[n++] = code >>> 8;
    bytes[n++] = code & 255;
  }
  return bytes.subarray(0, n);
}

// pb-actions.js
import { existsSync, statSync, realpathSync, lstatSync } from "node:fs";

// import-source-host.js
import { join } from "node:path";

// import-source-format.js
var sourceLimit = 16 * 1024 * 1024;
function sourceFilename(name3) {
  return typeof name3 === "string" && /^[^<>:"/\\|?*\x00-\x1f]+\.sr[adfmqsuwpjx]$/iu.test(name3) && !/^(?:\.| |(?:con|nul|prn|aux|com[1-9]|lpt[1-9])\.)/i.test(name3);
}
function importBody(name3, text) {
  if (!sourceFilename(name3)) throw Error("\u8BF7\u9009\u62E9 PowerBuilder \u5BFC\u51FA\u7684 .sr* \u5BF9\u8C61\u6E90\u6587\u4EF6\u3002");
  if (typeof text !== "string" || /[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(text)) throw Error("\u4E0D\u662F\u6709\u6548\u7684\u6587\u672C\u6E90\u6587\u4EF6\u3002");
  let body = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const header = /^\$PBExportHeader\$([^\n]*)\n?/i.exec(body);
  if (header) {
    if (header[1].trim().toLowerCase() !== name3.toLowerCase()) throw Error("\u6587\u4EF6\u540D\u4E0E $PBExportHeader$ \u4E2D\u7684\u5BF9\u8C61\u540D\u4E0D\u4E00\u81F4\uFF0C\u672A\u5BFC\u5165\u3002");
    body = body.slice(header[0].length).replace(/^(?:\$PBExportComments\$[^\n]*(?:\n|$))+/i, "");
  }
  if (!body.trim()) throw Error("\u6E90\u6587\u4EF6\u6CA1\u6709\u5BF9\u8C61\u5B9A\u4E49\u3002");
  return body;
}

// import-source-host.js
async function importProjectSource(ctx, { project, roots, policy, writableRoots, payload, signal }) {
  const { library: library2, name: name3, source, version } = payload;
  const matches = typeof library2 === "string" && /^[^<>:"/\\|?*\x00-\x1f]+\.pbl$/i.test(library2) && project.pblMounts?.filter((lib) => lib.name.toLowerCase() === library2.toLowerCase());
  if (project.kind !== "pbt" || matches?.length !== 1) throw Error("\u8BF7\u9009\u62E9\u5F53\u524D PB \u5DE5\u7A0B\u4E2D\u5DF2\u767B\u8BB0\u7684 PBL \u5E93\u3002");
  if (typeof source !== "string" || Buffer.byteLength(source) > sourceLimit) throw Error("\u8BF7\u9009\u62E9\u4E0D\u8D85\u8FC7 16 MiB \u7684\u5BF9\u8C61\u6E90\u7801\u3002");
  const content = importBody(name3, source), path = join(project.root, matches[0].name, name3);
  const fs = ctx.fs, target = await fs.resolve(path, { signal });
  const records = Object.getOwnPropertyDescriptor(fs, /* @__PURE__ */ Symbol.for("@local/dsh-pbnpm/filesystem"))?.value?.records;
  const record = records?.get(project.plugin);
  if (!record?.overlay.isVirtual(target)) throw Error("PBL \u5E93\u672A\u6302\u8F7D\uFF0C\u4E0D\u80FD\u5BFC\u5165\u5230\u666E\u901A\u6587\u4EF6\u5939\u3002");
  if (policy.mode !== "danger-full-access") {
    const allowed = policy.mode === "workspace-write" && await Promise.all(writableRoots(policy).map((p) => fs.resolve(p, { signal })));
    if (!allowed || !allowed.some((p) => fs.contains(p, target))) throw Error("\u76EE\u6807\u5E93\u4E0D\u5728\u4F1A\u8BDD\u53EF\u5199\u8303\u56F4\u5185\u3002");
  }
  if (project.pbVersion <= 90) encodeGbk(content);
  const info2 = await fs.stat(target, signal);
  if (info2 && info2.type !== "file") throw Error("\u76EE\u6807\u4E0D\u662F\u5E93\u4E2D\u7684\u5BF9\u8C61\u3002");
  if (!version && info2) return { confirmVersion: info2.version };
  if (version && info2?.version !== version) throw Error("\u786E\u8BA4\u540E\u5E93\u5DF2\u53D8\u5316\uFF0C\u8BF7\u91CD\u65B0\u68C0\u67E5\u518D\u5BFC\u5165\u3002");
  const expected = info2 ? { kind: "replaceIfVersion", version } : { kind: "createIfAbsent" };
  const write = () => fs.writeText(target, content, expected, signal, policy);
  if (record.overlay.mirrorsProjectSource) await write();
  else await roots.saveSource({ path, beforeSource: info2 ? await fs.readText(target, signal) : null, content, policy, signal, write });
  return { path, name: name3 };
}

// pb-actions.js
import { randomUUID } from "node:crypto";
import { basename, dirname as dirname2, extname, isAbsolute as isAbsolute2, join as join3, resolve } from "node:path";
function pbPythonRuntime(required = true) {
  for (const name3 of ["dsh-pbnpm-pbd", "pbnpm-pbd", "../pbnpm-pbd"]) {
    const python = resolve(import.meta.dirname, "..", name3, "python34_full", "python.exe");
    if (existsSync(python)) return python;
  }
  if (!required) return null;
  throw new Error("\u7F3A\u5C11 PB \u8FD0\u884C\u73AF\u5883\uFF0C\u8BF7\u5B89\u88C5\u5E26 x86 Python \u7684 pbnpm-pbd \u63D2\u4EF6\u3002");
}
function asset(input, extension, project) {
  if (!input) return "";
  const path = resolve(dirname2(project), input);
  if (extname(path).toLowerCase() !== extension || !statSync(path, { throwIfNoEntry: false })?.isFile()) throw new Error(`\u672A\u627E\u5230 ${extension} \u6587\u4EF6\uFF1A${path}`);
  return path;
}
var pbtArgs = (target, version) => ["run", target, "--pb-version", String(version), ...version >= 90 ? ["--require-ide-mode"] : []];
var workerPath = join3(import.meta.dirname, "pb-project.py");
function createPbActions(ctx, {
  roots,
  sessionOf,
  writableRoots,
  python = pbPythonRuntime,
  nativeBuild = false,
  toolDirs = () => [],
  platform = process.platform,
  env = process.env
}) {
  const jobs = /* @__PURE__ */ new Map(), lifetime = new AbortController();
  const tempHeader = /^WORLD_PB_TEMP:(system|private|unavailable)\r?\n/;
  const wineTempHeader = /^WORLD_PB_TEMP:(system|private|unavailable)\r?\n/m;
  function readTemp(job) {
    if (!job.reader || job.diagnostics.temp) return;
    const chunk = job.reader.readFrom(0);
    const header = job.winePbt ? wineTempHeader : tempHeader;
    if (job.winePbt || !chunk.lossy) job.diagnostics.temp = header.exec(chunk.text)?.[1] || null;
    if (job.diagnostics.temp || !job.winePbt && (chunk.lossy || chunk.text.length >= 32)) delete job.reader;
  }
  function snapshot(job) {
    if (!job) return null;
    readTemp(job);
    return { action: job.action, running: job.running, error: job.error, output: job.output, diagnostics: { ...job.diagnostics } };
  }
  return {
    async call(op, payload, signal) {
      const { root, sessionId } = payload;
      if (!sessionId || typeof root !== "string" || !isAbsolute2(root)) throw new Error("\u6CA1\u6709\u9009\u4E2D PB \u5DE5\u7A0B\u3002");
      const pathKey = (path) => platform === "win32" ? resolve(path).toLowerCase() : resolve(path);
      const key4 = JSON.stringify([sessionId, pathKey(root)]);
      if (op === "status") {
        if (!jobs.has(key4)) return null;
        await sessionOf(payload, signal, "WORLD_PB_SESSION", true);
        return snapshot(jobs.get(key4));
      }
      if (op === "stop") {
        await sessionOf(payload, signal, "WORLD_PB_SESSION");
        const job2 = jobs.get(key4);
        if (!job2?.running || job2.diagnostics.id !== payload.id) return { running: false };
        if (!job2.stop) throw new Error("\u53EA\u80FD\u505C\u6B62\u5DF2\u542F\u52A8\u7684 PB \u8FDC\u7A0B\u7A0B\u5E8F\u3002");
        job2.stop();
        let timer;
        try {
          await Promise.race([job2.done, new Promise((_, reject) => {
            timer = setTimeout(() => reject(new Error("\u7B49\u5F85 PB \u7A0B\u5E8F\u9000\u51FA\u8D85\u65F6\u3002")), 1e4);
          })]);
        } finally {
          clearTimeout(timer);
        }
        return { running: false };
      }
      if (!["run", "build", "build-pbd", "import-source"].includes(op)) throw new Error("\u672A\u77E5\u5DE5\u7A0B\u64CD\u4F5C\u3002");
      const session = await sessionOf(payload, signal, "WORLD_PB_SESSION");
      const policy = ctx.sandboxPolicy.resolve({ session });
      if (policy.mode === "read-only") throw new Error("\u53EA\u8BFB\u4F1A\u8BDD\u4E0D\u80FD\u8FD0\u884C\u3001\u6253\u5305\u6216\u5BFC\u5165\u6E90\u7801\u3002");
      const project = await roots.project(root, signal);
      if (!project) throw new Error("\u5DE5\u7A0B\u672A\u767B\u8BB0\u6216\u5DF2\u79FB\u9664\uFF0C\u8BF7\u91CD\u65B0\u6253\u5F00\u5DE5\u7A0B\u3002");
      const target = project.pbtPath, version = project.pbVersion;
      if (!Number.isSafeInteger(version) || version < 1) throw new Error("\u8BF7\u5148\u8BBE\u7F6E\u6B64\u5DE5\u7A0B\u7684 PBVM \u7248\u672C\u3002");
      if (op === "import-source") return importProjectSource(ctx, {
        project,
        roots,
        policy,
        writableRoots,
        payload,
        signal: signal ? AbortSignal.any([signal, lifetime.signal]) : lifetime.signal
      });
      const wineRun = platform === "linux" && op === "run" ? await Promise.resolve().then(() => (init_pb_wine(), pb_wine_exports)) : null;
      const viewerUrl = wineRun?.viewerUrlFor(env);
      const runPbt = op === "run" && project.kind === "pbt";
      const interpreter = runPbt && version < 90 && (wineRun && env.WORLD_PB_PYTHON || python(false));
      let native;
      const buildNative = nativeBuild && (op === "build" || op === "build-pbd");
      if (buildNative || runPbt && !interpreter) {
        native = toolDirs().map((dir) => join3(dir, "pbnpm.exe")).find((path) => isAbsolute2(path) && statSync(path, { throwIfNoEntry: false })?.isFile());
        if (!native) throw new Error("\u672A\u627E\u5230 PBT \u542F\u52A8\u5668\uFF0C\u8BF7\u5B89\u88C5\u5E26 pbnpm.exe\uFF08PB9+ \u9700\u8981 0.8.7 \u6216\u66F4\u9AD8\u7248\u672C\uFF09\u7684 pbnpm \u63D2\u4EF6\u3002");
      }
      const args = buildNative ? ["build", op === "build" ? "exe" : "pbd", target, "--pb-version", String(version)] : [op, target, String(version)];
      if (runPbt && !native && version === 80) {
        let writable = policy.mode === "danger-full-access";
        if (policy.mode === "workspace-write") {
          const dir = await ctx.fs.resolve(realpathSync(dirname2(target)), { signal });
          const allowed = await Promise.all(writableRoots(policy).map((p) => ctx.fs.resolve(p, { signal })));
          writable = allowed.some((p) => ctx.fs.contains(p, dir));
        }
        if (writable) args.push("--allow-local-run-files");
      }
      let output = "";
      if (op === "build-pbd") {
        if (platform !== "win32") throw new Error("\u7F16\u8BD1 PBD \u9700\u8981 Windows \u4E0B\u7684 PBORCA\u3002");
        const name3 = payload.library;
        if (project.kind !== "pbt" || typeof name3 !== "string" || !/^[^<>:"/\\|?*\x00-\x1f]+\.pbl$/i.test(name3)) throw new Error("\u8BF7\u9009\u62E9\u5DF2\u767B\u8BB0 PBT \u5DE5\u7A0B\u4E2D\u7684 PBL \u5E93\u3002");
        const matches = project.pblMounts?.filter((lib) => lib.name.toLowerCase() === name3.toLowerCase());
        if (matches?.length !== 1) throw new Error("\u5DE5\u7A0B\u4E2D\u627E\u4E0D\u5230\u552F\u4E00\u5BF9\u5E94\u7684 PBL \u5E93\uFF0C\u8BF7\u91CD\u65B0\u767B\u8BB0\u5DE5\u7A0B\u3002");
        const library2 = realpathSync.native(matches[0].path);
        if (!/\.pbl$/i.test(library2) || !statSync(library2).isFile()) throw new Error("\u767B\u8BB0\u7684\u5E93\u4E0D\u662F PBL \u6587\u4EF6\u3002");
        output = library2.slice(0, -4) + ".pbd";
        if (policy.mode !== "danger-full-access") {
          const parent = await ctx.fs.resolve(dirname2(output), { signal });
          const allowed = await Promise.all(writableRoots(policy).map((p) => ctx.fs.resolve(p, { signal })));
          if (policy.mode !== "workspace-write" || !allowed.some((p) => ctx.fs.contains(p, parent))) throw new Error("PBL \u6240\u5728\u76EE\u5F55\u4E0D\u5728\u4F1A\u8BDD\u53EF\u5199\u8303\u56F4\u5185\u3002");
        }
        const st = lstatSync(output, { throwIfNoEntry: false, bigint: true });
        if (st && !st.isFile()) throw new Error("PBD \u8F93\u51FA\u8DEF\u5F84\u4E0D\u662F\u666E\u901A\u6587\u4EF6\u3002");
        const stamp4 = st && `${st.dev}:${st.ino}:${st.size}:${st.mtimeNs}`;
        const confirmation = st && JSON.stringify([output, stamp4]);
        if (st && payload.overwrite !== confirmation) {
          if (payload.overwrite) throw new Error("PBD \u5DF2\u53D8\u5316\uFF0C\u8BF7\u91CD\u65B0\u7F16\u8BD1\u5E76\u786E\u8BA4\u8986\u76D6\u3002");
          return { confirmOverwrite: confirmation, output };
        }
        const expected = st ? `${st.size}:${st.mtimeNs}` : "new";
        if (buildNative) args.push("--library", library2, "--expected", expected);
        else args.push(library2, expected);
      }
      if (op === "build") {
        if (project.kind !== "pbt") throw new Error("\u4E8C\u8FDB\u5236\u5DE5\u7A0B\u8BF7\u5148\u8FD8\u539F\u4E3A PBT/PBL \u518D\u6253\u5305\u3002");
        if (!["embedded", "external"].includes(payload.mode)) throw new Error("\u65E0\u6548\u7684 PBD \u6A21\u5F0F\u3002");
        if (!payload.directory || !isAbsolute2(payload.directory)) throw new Error("\u8BF7\u9009\u62E9\u65B0\u8F93\u51FA\u76EE\u5F55\u7684\u7EDD\u5BF9\u8DEF\u5F84\u3002");
        const dest = resolve(payload.directory);
        if (existsSync(dest)) throw new Error("\u8F93\u51FA\u76EE\u5F55\u5DF2\u5B58\u5728\uFF0C\u8BF7\u6307\u5B9A\u4E00\u4E2A\u65B0\u76EE\u5F55\uFF0C\u4E0D\u4F1A\u8986\u76D6\u5DF2\u6709\u7A0B\u5E8F\u3002");
        const parent = realpathSync(dirname2(dest)), directory2 = join3(parent, basename(dest));
        if (policy.mode === "workspace-write") {
          const allowed = await Promise.all(writableRoots(policy).map((p) => ctx.fs.resolve(p, { signal })));
          const dir = await ctx.fs.resolve(parent, { signal });
          if (!allowed.some((p) => ctx.fs.contains(p, dir))) throw new Error("\u8F93\u51FA\u76EE\u5F55\u4E0D\u5728\u4F1A\u8BDD\u53EF\u5199\u8303\u56F4\u5185\u3002");
        }
        const icon = asset(payload.icon, ".ico", target), pbr = asset(payload.pbr, ".pbr", target);
        if (buildNative) {
          args.push("--out", directory2, "--mode", payload.mode);
          if (icon) args.push("--icon", icon);
          if (pbr) args.push("--pbr", pbr);
        } else args.push(directory2, payload.mode, icon, pbr);
        output = join3(directory2, basename(target, extname(target)) + ".exe");
      }
      const busy = [...jobs.values()].filter((job2) => job2.running);
      if (busy.some((job2) => pathKey(job2.target) === pathKey(target))) throw new Error("\u8BE5\u5DE5\u7A0B\u5DF2\u6709\u4EFB\u52A1\u5728\u8FD0\u884C\u3002");
      if (op === "build-pbd" && busy.some((job2) => job2.output && pathKey(job2.output) === pathKey(output))) throw new Error("\u6B64 PBD \u6B63\u5728\u751F\u6210\u3002");
      if (busy.length >= 4) throw new Error("PB \u8FD0\u884C\u4EFB\u52A1\u8FC7\u591A\uFF0C\u8BF7\u5148\u5173\u95ED\u4E00\u4E2A\u7A0B\u5E8F\u3002");
      if (jobs.size >= 64 && !jobs.has(key4)) {
        const oldest = [...jobs].find(([, job2]) => !job2.running);
        if (oldest) jobs.delete(oldest[0]);
      }
      signal?.throwIfAborted();
      lifetime.signal.throwIfAborted();
      const subprocess = ctx.get("subprocess");
      if (!subprocess) throw new Error("\u5BBF\u4E3B\u672A\u63D0\u4F9B\u8FDB\u7A0B\u670D\u52A1\u3002");
      const tempRoots = policy.mode === "workspace-write" ? writableRoots(policy) : policy.mode === "danger-full-access" ? [process.env.LOCALAPPDATA, dirname2(target)] : [];
      const began = Date.now();
      const job = { action: op, target, winePbt: Boolean(wineRun && interpreter), running: true, error: "", output, diagnostics: { id: randomUUID(), spawned: false, temp: null } };
      const launch = async (roots2) => {
        lifetime.signal.throwIfAborted();
        const tempArgs = roots2.filter((dir) => dir && isAbsolute2(dir)).flatMap((dir) => ["--temp-root", dir]);
        const options = {
          cwd: dirname2(target),
          signal: lifetime.signal,
          graceMs: 1500,
          stdio: { stdin: "ignore", stdout: { maxBytes: 32768 }, stderr: { maxBytes: 32768 } }
        };
        const handle = wineRun ? await wineRun.spawnWineRun({ subprocess, options, env, interpreter, native, project, args, roots: roots2, workerPath, pbtArgs, job }) : subprocess.spawn({ ...options, argv: native ? [native, ...buildNative ? args : pbtArgs(target, version)] : [interpreter || python(), "-I", "-B", "-u", workerPath, ...tempArgs, ...args] });
        job.diagnostics.spawned = true;
        if (!native) job.reader = handle.collected.stderr;
        const result = await handle.done;
        readTemp(job);
        job.diagnostics.exitCode = result.exitCode;
        if (!job.stopRequested && (result.exitCode !== 0 || result.signal)) {
          const code = Number.isInteger(result.exitCode) ? result.exitCode >>> 0 : null;
          const reason = result.signal || (code >= 2147483648 ? `0x${code.toString(16).toUpperCase()}` : result.exitCode);
          const logs = [handle.collected.stderr, handle.collected.stdout].map((stream) => stream?.readFrom(0).text.replace(job.winePbt ? wineTempHeader : tempHeader, "").trim()).filter(Boolean).join("\n");
          job.error = `\u8FDB\u7A0B\u9000\u51FA\uFF1A${reason}${code === 3221226356 ? "\uFF08Windows \u68C0\u6D4B\u5230\u5806\u635F\u574F\uFF09" : ""}${logs ? "\n" + logs.slice(-6e3) : ""}`;
        }
      };
      jobs.set(key4, job);
      job.done = launch(tempRoots).catch((error) => {
        job.error = String(error.message || error);
      }).finally(() => {
        job.running = false;
        delete job.stop;
        job.diagnostics.elapsedMs = Date.now() - began;
        delete job.reader;
      });
      return { ...snapshot(job), ...wineRun ? { viewerUrl, waitForWorker: Boolean(interpreter) } : {} };
    },
    async dispose() {
      for (const job of jobs.values()) job.stop?.();
      lifetime.abort();
      await Promise.allSettled([...jobs.values()].map((job) => job.done));
      jobs.clear();
    }
  };
}

// baseline-host.js
var exec = promisify2(execFile);
var hash = (s) => createHash3("sha256").update(s).digest("hex");
var key = (p) => process.platform === "win32" ? resolve2(p).toLowerCase() : resolve2(p);
var clean = (s) => s.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
var stamp = (s) => `${s.dev}:${s.ino}:${s.size}:${s.mtimeNs}`;
var regular = async (p) => {
  try {
    return stamp(await stat(p, { bigint: true }));
  } catch (e) {
    if (e.code === "ENOENT") return null;
    throw e;
  }
};
var leaf = (s) => typeof s === "string" && !/[<>:"/\\|?*\x00-\x1f]/u.test(s);
var stub = (i, p) => `${i}/${basename2(p)}`;
var tick = () => new Promise((r) => setImmediate(r));
async function capture(dir, project, signal, commitId) {
  const handles = [], libs = [];
  let bytes = 0n;
  try {
    await mkdir(dir, { recursive: true });
    for (const { name: name3, path } of project.mounts) {
      signal.throwIfAborted();
      let fd;
      try {
        fd = await open(path, "r");
      } catch (error) {
        if (commitId && error.code === "ENOENT") continue;
        throw error;
      }
      handles.push(fd);
      const st = await fd.stat({ bigint: true });
      if (!st.isFile()) throw Error(`\u5E93\u4E0D\u662F\u6587\u4EF6\uFF1A${name3}`);
      bytes += st.size;
      libs.push({ name: name3, stamp: stamp(st), file: stub(libs.length, path) });
    }
    const disk = await statfs(dir, { bigint: true });
    if (bytes + 16n * 1024n * 1024n > disk.bavail * disk.bsize) throw Error("\u4E34\u65F6\u57FA\u7EBF\u7F13\u5B58\u7684\u53EF\u7528\u7A7A\u95F4\u4E0D\u8DB3\u3002");
    const buf = Buffer.allocUnsafe(1024 * 1024);
    for (const [i, fd] of handles.entries()) {
      await mkdir(dirname3(join4(dir, libs[i].file)), { recursive: true });
      const dest = await open(join4(dir, libs[i].file), "w", 384);
      try {
        for (; ; ) {
          signal.throwIfAborted();
          const { bytesRead: n } = await fd.read(buf, 0, buf.length, null);
          if (!n) break;
          for (let off = 0; off < n; ) off += (await dest.write(buf, off, n - off, null)).bytesWritten;
        }
      } finally {
        await dest.close();
      }
      if (stamp(await fd.stat({ bigint: true })) !== libs[i].stamp) throw Error(`\u5EFA\u7ACB\u57FA\u7EBF\u671F\u95F4 ${libs[i].name} \u88AB\u539F\u5730\u4FEE\u6539\uFF0C\u672A\u4F7F\u7528\u4E0D\u4E00\u81F4\u7684\u5FEB\u7167\u3002`);
    }
    if (libs.some((l) => /\.pbd$/i.test(l.name))) await writeFile(join4(dir, "context.pbt"), encodeGbk(`appname "baseline";
applib "${libs[0]?.file || ""}";
LibList "${libs.map((l) => l.file).join(";")}";
`));
    const data = { id: commitId || randomUUID2(), libs, pbVersion: project.pbVersion, pcodeVersion: project.pcodeVersion || 0 };
    await writeFile(join4(dir, "pending.json"), JSON.stringify(data));
    signal.throwIfAborted();
    await rename(join4(dir, "pending.json"), join4(dir, "manifest.json"));
    return data;
  } finally {
    await Promise.all(handles.map((fd) => fd.close()));
  }
}
async function pbl(path, name3, signal) {
  const fd = await open(path, "r");
  try {
    const st = await fd.stat(), info2 = { type: "file", size: st.size, version: "snapshot" };
    const snapshot = st.size <= (name3 ? 8 : 128) * 1024 * 1024 ? await fd.readFile({ signal }) : null;
    const lib = await openLibrary({ snapshot, stat: () => info2, readByteRange: async (_, { offset, length }) => {
      const b = Buffer.allocUnsafe(length), r = await fd.read(b, 0, length, offset);
      return b.subarray(0, r.bytesRead);
    } }, { displayPath: path }, { FsError: Error, maxEntries: 1e5, maxIndexNodes: 16384, maxSourceBytes: 16 * 1024 * 1024 }, signal);
    if (name3) {
      const e = lib.entries.get(name3.toLowerCase());
      return e ? clean(await lib.source(e)) : "";
    }
    const rows = [];
    let until = performance.now() + 5;
    for (const e of lib.entries.values()) {
      rows.push([e.name, hash(clean(await lib.source(e)))]);
      if (performance.now() > until) {
        await tick();
        signal.throwIfAborted();
        until = performance.now() + 5;
      }
    }
    return rows;
  } finally {
    await fd.close();
  }
}
var uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
var revisionDir = (dir, id) => id ? join4(dir, "rev-" + id) : dir;
var cache = (dir, base) => ({ dir, base, indexes: /* @__PURE__ */ new Map(), changes: /* @__PURE__ */ new Map(), sources: /* @__PURE__ */ new Map(), chars: 0 });
var headInfo = (e) => ({ id: e.head.base.id, canUndo: e.history.length > 0 });
var removeTree = (dir) => rm(dir, { recursive: true, force: true, maxRetries: 4 });
async function loadSnapshot(dir, id) {
  const path = revisionDir(dir, id), data = JSON.parse(await readFile2(join4(path, "manifest.json"), "utf8"));
  if (!uuid.test(data.id) || id && data.id !== id || !Array.isArray(data.libs) || data.libs.some((l, i) => !leaf(l.name) || !l.file.startsWith(i + "/") || !leaf(l.file.slice(("" + i).length + 1)) || !/\.(pbl|pbd|exe)$/i.test(l.file))) throw Error("\u4E34\u65F6\u57FA\u7EBF\u6E05\u5355\u635F\u574F\u3002");
  return cache(path, data);
}
async function readHistory(dir) {
  let history;
  try {
    history = JSON.parse(await readFile2(join4(dir, "history.json"), "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
  if (!Array.isArray(history) || history.some((id) => typeof id !== "string" || !uuid.test(id))) throw Error("\u57FA\u7EBF\u63D0\u4EA4\u8BB0\u5F55\u635F\u574F\u3002");
  return history;
}
async function importWindowBaseline(home, dir, p) {
  if (await regular(join4(dir, "manifest.json"))) return;
  const previous = Array.isArray(p.previousWindows) ? p.previousWindows.filter((id) => typeof id === "string" && /^editor-\d+$/.test(id)) : [];
  for (const session of /* @__PURE__ */ new Set([p.sessionId, ...previous, "editor-1"])) {
    const old = join4(home, hash(JSON.stringify([session, key(p.root)])));
    if (!await regular(join4(old, "manifest.json"))) continue;
    const stage = await mkdtemp(join4(home, "import-"));
    try {
      await cp(old, stage, { recursive: true });
      await loadSnapshot(stage, (await readHistory(stage)).at(-1));
      await rename(stage, dir);
    } finally {
      await removeTree(stage);
    }
    return;
  }
}
function createPbBaselines(ctx, { roots, sessionOf, home = join4(process.env.DSH_HOME || join4(homedir(), ".dsh"), "world", "pb-baselines-v1"), python = pbPythonRuntime, compiledIndex, withProjectLock }) {
  const entries = /* @__PURE__ */ new Map(), removals = /* @__PURE__ */ new Map(), pending = /* @__PURE__ */ new Set(), lifetime = new AbortController();
  const init = (dir, loadProject) => {
    let e = entries.get(dir);
    if (e) return e;
    e = { ctrl: new AbortController(), history: [], readers: /* @__PURE__ */ new Set(), writing: null };
    entries.set(dir, e);
    const signal = AbortSignal.any([lifetime.signal, e.ctrl.signal]);
    e.ready = (async () => {
      await removals.get(dir);
      signal.throwIfAborted();
      const project = await loadProject(signal);
      signal.throwIfAborted();
      if (!project?.mounts) throw Error("\u672A\u627E\u5230\u767B\u8BB0\u7684\u5DE5\u7A0B\u5E93\u3002");
      e.history = await readHistory(dir);
      try {
        e.head = await loadSnapshot(dir, e.history.at(-1));
      } catch (err) {
        if (e.history.length || err.code !== "ENOENT") throw err;
        if (!project.mounts.length) throw Error("\u672A\u627E\u5230\u767B\u8BB0\u7684\u5DE5\u7A0B\u5E93\u3002");
        try {
          e.head = cache(dir, await capture(dir, project, signal));
        } catch (error) {
          await removeTree(dir);
          throw error;
        }
      }
      const keep = new Set(e.history);
      for (const name3 of await readdir(dir)) if (name3.startsWith("rev-") && uuid.test(name3.slice(4)) && !keep.has(name3.slice(4))) await removeTree(join4(dir, name3));
    })();
    e.ready.catch(() => {
      if (entries.get(dir) === e) entries.delete(dir);
    });
    return e;
  };
  async function rows(e, file, path, version, signal) {
    if (!version) return /* @__PURE__ */ new Map();
    const cached = e.indexes.get(path);
    if (cached?.version === version) return cached.rows;
    const list = file.name.toLowerCase().endsWith(".pbl") ? await pbl(path, null, signal) : compiledIndex ? await compiledIndex(path, signal, true) : JSON.parse((await exec(python(), ["-I", "-B", join4(import.meta.dirname, "pb-baseline-index.py"), path], { signal, windowsHide: true, timeout: 12e4, maxBuffer: 32 * 1024 * 1024 })).stdout);
    const map = new Map(list.map(([name3, sha, binary]) => [name3.toLowerCase(), { name: name3, sha, binary }]));
    signal.throwIfAborted();
    e.indexes.set(path, { version, rows: map });
    return map;
  }
  async function query(op, p, project, e, signal) {
    const { dir, base } = e;
    const old = new Map(base.libs.map((l) => [l.name.toLowerCase(), l])), now = new Map(project.mounts.map((l) => [l.name.toLowerCase(), l]));
    if (op === "status") {
      const files = [];
      for (const k2 of /* @__PURE__ */ new Set([...old.keys(), ...now.keys()])) {
        signal.throwIfAborted();
        const a2 = old.get(k2), b2 = now.get(k2), v = b2 && (b2.snapshotStamp ?? await regular(b2.path));
        if (a2 && v === a2.stamp) continue;
        const cached = e.changes.get(k2);
        if (cached && cached.version === v && cached.path === b2?.path) {
          for (const f of cached.files) files.push(f);
          continue;
        }
        const start = files.length;
        const before2 = a2 ? await rows(e, a2, join4(dir, a2.file), a2.stamp, signal) : /* @__PURE__ */ new Map();
        const after2 = b2 ? await rows(e, b2, b2.path, v, signal) : /* @__PURE__ */ new Map();
        if (b2 && !b2.snapshotStamp && v !== await regular(b2.path)) throw Error("\u5E93\u6B63\u5728\u53D8\u5316\uFF0C\u8BF7\u5237\u65B0\u6E90\u4EE3\u7801\u7BA1\u7406\u3002");
        for (const n of /* @__PURE__ */ new Set([...before2.keys(), ...after2.keys()])) {
          const x = before2.get(n), y = after2.get(n);
          if (x?.sha === y?.sha) continue;
          const path = `${(b2 || a2).name}/${(y || x).name}`;
          files.push({ path, open: y ? path : "", worktree: !x ? "A" : !y ? "D" : "M", unstaged: true });
        }
        e.changes.set(k2, { version: v, path: b2?.path, files: files.slice(start) });
      }
      return { files: files.sort((a2, b2) => a2.path.localeCompare(b2.path)) };
    }
    const parts = typeof p.path === "string" && p.path.split("/");
    if (!parts || parts.length !== 2 || !parts.every(leaf) || !sourceName(parts[1])) throw Error("\u65E0\u6548\u7684\u5E93\u5BF9\u8C61\u3002");
    const [lib, name3] = parts, k = lib.toLowerCase(), a = old.get(k), b = now.get(k);
    if (!a && !b) {
      if (op === "diff" && p.draft == null && /\.pb[ld]$/i.test(lib)) return { patch: "", truncated: false };
      throw Error("\u4E0D\u5C5E\u4E8E\u5F53\u524D\u5DE5\u7A0B\u7684\u5E93\u3002");
    }
    async function original() {
      if (!a) return "";
      const path = join4(dir, a.file);
      if (/\.pbl$/i.test(a.name)) return pbl(path, name3, signal);
      const config = Object.getOwnPropertyDescriptor(ctx.fs, /* @__PURE__ */ Symbol.for("@local/dsh-pbnpm/filesystem"))?.value?.records.get(project.plugin)?.config;
      const obj = (await rows(e, a, path, a.stamp, signal)).get(name3.toLowerCase());
      if (!obj) return "";
      if (!config?.python) throw Error("\u672A\u5B89\u88C5 PBD \u6E90\u7801\u63D0\u4F9B\u7A0B\u5E8F\u3002");
      return clean(await config.python.execute({ operation: "source", path, binary: obj.binary, project: join4(dir, "context.pbt"), pbVersion: base.pbVersion, pcodeVersion: base.pcodeVersion, runtimeDir: config.pbRuntimeRoot, maxSourceBytes: config.maxSourceBytes, workDir: config.compileWorkDir }, signal));
    }
    const object = p.path.toLowerCase();
    let before = e.sources.get(object);
    if (before === void 0) {
      before = await original();
      signal.throwIfAborted();
      if (before.length <= 4 * 1024 * 1024 && !e.sources.has(object)) {
        e.sources.set(object, before);
        e.chars += before.length;
        while (e.sources.size > 24 || e.chars > 4 * 1024 * 1024) {
          const first = e.sources.keys().next().value;
          e.chars -= e.sources.get(first).length;
          e.sources.delete(first);
        }
      }
    }
    if (op === "source") return { source: before };
    if (op !== "diff") throw Error("\u672A\u77E5\u7684\u57FA\u7EBF\u64CD\u4F5C\u3002");
    let after = "";
    if (p.draft != null) {
      if (typeof p.draft !== "string" || Buffer.byteLength(p.draft) > 16 * 1024 * 1024) throw Error("\u8349\u7A3F\u8D85\u8FC7\u5DEE\u5F02\u9884\u89C8\u4E0A\u9650\u3002");
      after = clean(p.draft);
    } else if (b && await regular(b.path)) {
      const target = await ctx.fs.resolve(join4(project.root, b.name, name3), { signal });
      if (await ctx.fs.stat(target, signal)) after = clean(await ctx.fs.readText(target, signal));
    }
    const patch = before === after ? "" : createTwoFilesPatch("a/" + p.path, "b/" + p.path, before, after, "", "", { timeout: 150, maxEditLength: 3e4 });
    if (patch == null) throw Error("\u5BF9\u8C61\u5DEE\u5F02\u8FC7\u5927\uFF0C\u65E0\u6CD5\u751F\u6210\u6587\u672C\u8865\u4E01\u3002");
    return { patch: patch.slice(0, 512 * 1024), truncated: patch.length > 512 * 1024 };
  }
  async function changeHead(op, p, entry, dir, signal) {
    const previous = entry.head;
    let next, history, created;
    try {
      if (op === "undo") {
        if (!entry.history.length) throw Error("\u6CA1\u6709\u53EF\u64A4\u9500\u7684\u4E34\u65F6\u57FA\u7EBF\u63D0\u4EA4\u3002");
        history = entry.history.slice(0, -1);
        next = await loadSnapshot(dir, history.at(-1));
      } else {
        const project = await roots.project(p.root, signal);
        if (!project?.mounts) throw Error("\u5DE5\u7A0B\u4E0D\u518D\u53EF\u7528\u3002");
        const id = randomUUID2();
        created = revisionDir(dir, id);
        next = cache(created, await capture(created, project, signal, id));
        const mounts = next.base.libs.map((l) => ({ name: l.name, path: join4(created, l.file), snapshotStamp: l.stamp }));
        const status = await query("status", p, { mounts }, cache(previous.dir, previous.base), signal);
        if (!status.files.length) throw Error("\u6CA1\u6709\u53EF\u63D0\u4EA4\u7684\u5DF2\u4FDD\u5B58\u5BF9\u8C61\u66F4\u6539\u3002");
        history = [...entry.history, id];
      }
      await writeFile(join4(dir, "history.pending"), JSON.stringify(history));
      signal.throwIfAborted();
      await rename(join4(dir, "history.pending"), join4(dir, "history.json"));
      entry.head = next;
      entry.history = history;
      created = null;
      if (op === "undo") {
        await Promise.allSettled([...entry.readers]);
        await removeTree(previous.dir).catch(() => {
        });
      }
      return headInfo(entry);
    } finally {
      if (created) await removeTree(created);
    }
  }
  async function operate(op, p, requestSignal, dir, project) {
    if (op === "forget") {
      const e2 = entries.get(dir);
      e2?.ctrl.abort();
      entries.delete(dir);
      const prior = removals.get(dir);
      const job2 = (async () => {
        await prior;
        if (e2) await Promise.allSettled([e2.ready, e2.writing, ...e2.readers]);
        await removeTree(dir);
      })();
      removals.set(dir, job2);
      try {
        await job2;
      } finally {
        if (removals.get(dir) === job2) removals.delete(dir);
      }
      ;
      return {};
    }
    const e = op === "open" || withProjectLock ? init(dir, (s) => project || roots.project(p.root, s)) : entries.get(dir);
    if (!e) throw Error("\u4E34\u65F6\u57FA\u7EBF\u672A\u6253\u5F00\u3002");
    await e.ready;
    const signal = AbortSignal.any([requestSignal || lifetime.signal, lifetime.signal, e.ctrl.signal]);
    signal.throwIfAborted();
    if (op === "open") return headInfo(e);
    const info2 = headInfo(e);
    if (op !== "status" && p.id !== info2.id) throw Error("\u5DE5\u7A0B\u4E34\u65F6\u57FA\u7EBF\u5DF2\u5207\u6362\uFF0C\u8BF7\u5237\u65B0\u540E\u91CD\u8BD5\u3002");
    if (op === "commit" || op === "undo") {
      if (e.writing) throw Error("\u6B63\u5728\u66F4\u65B0\u4E34\u65F6\u57FA\u7EBF\uFF0C\u8BF7\u7A0D\u540E\u91CD\u8BD5\u3002");
      e.writing = changeHead(op, p, e, dir, signal);
      try {
        return await e.writing;
      } finally {
        e.writing = null;
      }
    }
    const head = e.head;
    const job = (async () => {
      const current2 = project || await roots.project(p.root, signal);
      if (!current2?.mounts) throw Error("\u5DE5\u7A0B\u4E0D\u518D\u53EF\u7528\u3002");
      const value = await query(op, p, current2, head, signal);
      return op === "status" ? { ...info2, ...value } : value;
    })();
    e.readers.add(job);
    try {
      return await job;
    } finally {
      e.readers.delete(job);
    }
  }
  async function projectOperation(op, p, requestSignal) {
    if (op === "forget") return {};
    const signal = op === "open" ? lifetime.signal : requestSignal || lifetime.signal;
    const project = await roots.project(p.root, signal);
    if (!project?.pbtPath) throw Error("\u672A\u627E\u5230\u767B\u8BB0\u7684\u5DE5\u7A0B\u3002");
    const dir = join4(home, hash(key(project.pbtPath)));
    await mkdir(home, { recursive: true });
    return withProjectLock(dir, async () => {
      const cached = entries.get(dir);
      if (cached) {
        if ((await readHistory(dir)).at(-1) !== cached.history.at(-1)) entries.delete(dir);
      } else await importWindowBaseline(home, dir, p);
      const value = await operate(op, p, requestSignal, dir, project);
      const entry = entries.get(dir);
      if (entry) {
        entries.delete(dir);
        entries.set(dir, entry);
        if (entries.size > 8) entries.delete(entries.keys().next().value);
      }
      return value;
    }, { signal, waitMs: 12e4 });
  }
  return { async call(op, p, requestSignal) {
    await sessionOf(p, requestSignal, "WORLD_PB_BASELINE", true);
    if (!p.root || !isAbsolute3(p.root)) throw Error("\u65E0\u6548\u7684\u5DE5\u7A0B\u8DEF\u5F84\u3002");
    if (!withProjectLock) return operate(op, p, requestSignal, join4(home, hash(JSON.stringify([p.sessionId, key(p.root)]))));
    const job = projectOperation(op, p, requestSignal);
    pending.add(job);
    try {
      return await job;
    } finally {
      pending.delete(job);
    }
  }, async dispose() {
    if (withProjectLock) await Promise.allSettled(pending);
    lifetime.abort();
    entries.clear();
  } };
}

// package-service.js
import { lstat as lstat2, open as open3, realpath as realpath2, stat as stat2 } from "node:fs/promises";
import { basename as basename4, dirname as dirname5, isAbsolute as isAbsolute4, join as join6, relative as relative2, resolve as resolve4, win32 as win322 } from "node:path";

// draft-libraries.js
import { copyFile, link, lstat, mkdir as mkdir2, mkdtemp as mkdtemp2, open as open2, readdir as readdir2, realpath, rename as rename2, rm as rm2, writeFile as writeFile2 } from "node:fs/promises";
import { basename as basename3, dirname as dirname4, extname as extname2, join as join5, relative, resolve as resolve3 } from "node:path";

// ../vendor/pbl-reader.js
var sourceName2 = (name3) => /^[^\\/:\x00]+\.sr[adfmqsuwpjx]$/iu.test(name3);
async function openLibrary2(io, target, config, signal) {
  const snapshot = io.snapshot;
  const fail = (message, code = "FS_IO_ERROR") => {
    throw new config.FsError(`${target.displayPath}: ${message}`, code);
  };
  const info2 = await io.stat(target, signal);
  if (!info2) fail("PBL not found", "FS_NOT_FOUND");
  if (info2.type !== "file" || info2.size === void 0) fail("PBL must be a regular file with a known byte size");
  if (snapshot && (!Buffer.isBuffer(snapshot) || snapshot.length !== info2.size)) fail("invalid PBL snapshot");
  const read = async (offset, length) => {
    if (signal?.aborted) fail("PBL operation aborted", "FS_ABORTED");
    if (offset < 0 || length < 0 || offset + length > info2.size) fail(`invalid PBL byte range ${offset}+${length}`);
    if (snapshot) return snapshot.subarray(offset, offset + length);
    const data = Buffer.from(await io.readByteRange(target, { offset, length }, signal));
    if (data.length !== length) fail("PBL changed or was truncated during reading", "FS_STALE_VERSION");
    return data;
  };
  if (info2.size < 1028 || (await read(0, 4)).toString("ascii") !== "HDR*") fail("missing PBL HDR* header");
  const unicode = (await read(512, 4)).toString("ascii") !== "FRE*";
  const isDat = 710164804;
  const decoder2 = new TextDecoder(unicode ? "utf-16le" : "gbk", { fatal: true });
  const pending = [unicode ? 1536 : 1024];
  const visited = /* @__PURE__ */ new Set();
  const entries = /* @__PURE__ */ new Map();
  let indexed = 0;
  while (pending.length) {
    const position = pending.pop();
    if (visited.has(position)) continue;
    if (visited.size >= config.maxIndexNodes) fail("PBL index exceeds maxIndexNodes", "FS_TOO_LARGE");
    visited.add(position);
    const node = await read(position, Math.min(3072, info2.size - position));
    if (node.length < 32) fail("truncated NOD* index");
    if (node.toString("ascii", 0, 4) !== "NOD*") fail(`missing NOD* at ${position}`);
    for (const offset2 of [4, 12]) {
      const child = node.readUInt32LE(offset2);
      if (child !== 0) pending.push(child);
    }
    const count = node.readUInt16LE(20);
    const header = unicode ? 28 : 24;
    let offset = 32;
    for (let i = 0; i < count; i++) {
      if (++indexed > config.maxEntries) fail("PBL index exceeds maxEntries", "FS_TOO_LARGE");
      if (offset + header > node.length || node.toString("ascii", offset, offset + 4) !== "ENT*") fail("invalid ENT* index");
      const length = node.readUInt16LE(offset + header - 2);
      if (offset + header + length > node.length) fail("truncated entry name");
      const name3 = decoder2.decode(node.subarray(offset + header, offset + header + length)).split("\0")[0];
      if (sourceName2(name3)) {
        const key4 = name3.toLowerCase();
        if (entries.has(key4)) fail(`duplicate source entry ${name3}`);
        entries.set(key4, {
          name: name3,
          modifiedAt: node.readUInt32LE(offset + (unicode ? 20 : 16)) * 1e3,
          block: node.readUInt32LE(offset + (unicode ? 12 : 8)),
          size: node.readUInt32LE(offset + (unicode ? 16 : 12)),
          comment: node.readUInt16LE(offset + (unicode ? 24 : 20))
        });
      }
      offset += header + length;
    }
  }
  if ((await io.stat(target, signal))?.version !== info2.version) fail("PBL changed during indexing", "FS_STALE_VERSION");
  return {
    version: info2.version,
    entries,
    encoding: unicode ? "utf-16le" : "gbk",
    async source(entry, format) {
      if (signal?.aborted) fail("PBL operation aborted", "FS_ABORTED");
      if (entry.size > config.maxSourceBytes) fail(`${entry.name} exceeds maxSourceBytes`, "FS_TOO_LARGE");
      if (entry.comment > entry.size) fail(`invalid comment length for ${entry.name}`);
      const blocks = /* @__PURE__ */ new Set();
      const chunks = snapshot ? null : [];
      const body = snapshot ? Buffer.allocUnsafe(entry.size) : null;
      let position = entry.block;
      let total = 0;
      while (position !== 0) {
        if (blocks.has(position)) fail(`cyclic DAT* chain for ${entry.name}`);
        blocks.add(position);
        if (snapshot && position + 10 > snapshot.length) fail(`truncated DAT* for ${entry.name}`);
        const header = snapshot ?? await read(position, 10);
        const offset = snapshot ? position : 0;
        if (header.readUInt32LE(offset) !== isDat) fail(`invalid DAT* for ${entry.name}`);
        const length = header.readUInt16LE(offset + 8);
        if (length > 502 || total + length > entry.size) fail(`invalid DAT* size for ${entry.name}`);
        if (snapshot) {
          if (position + 10 + length > snapshot.length) fail(`truncated DAT* for ${entry.name}`);
          snapshot.copy(body, total, position + 10, position + 10 + length);
        } else chunks.push(await read(position + 10, length));
        total += length;
        position = header.readUInt32LE(offset + 4);
      }
      if (total !== entry.size) fail(`truncated source ${entry.name}`);
      const raw = (body ?? Buffer.concat(chunks, total)).subarray(entry.comment);
      if (format === "raw" && snapshot) return raw;
      let text = decoder2.decode(raw);
      if (text.endsWith("\0")) text = text.replace(/\0+$/u, "");
      if (text.includes("\0")) fail(`${entry.name} contains NUL bytes`, "FS_NOT_TEXT");
      const utf8Bytes = Buffer.byteLength(text, "utf8");
      if (utf8Bytes > config.maxSourceBytes) fail(`${entry.name} exceeds UTF-8 maxSourceBytes`, "FS_TOO_LARGE");
      if (!snapshot && (await io.stat(target, signal))?.version !== info2.version) fail("PBL changed during reading", "FS_STALE_VERSION");
      return text;
    }
  };
}

// draft-bodies.json
var draft_bodies_default = {
  "uo_window.srw": 'forward\nglobal type uo_window from window\nend type\nend forward\n\nglobal type uo_window from window\ninteger width = 4754\ninteger height = 1980\nboolean titlebar = true\nstring title = "uo_window"\nboolean controlmenu = true\nboolean minbox = true\nboolean maxbox = true\nboolean resizable = true\nlong backcolor = 67108864\nstring icon = "AppIcon!"\nboolean center = true\nend type\nglobal uo_window uo_window\n\n\non uo_window.create\nend on\n\non uo_window.destroy\nend on\n\n',
  "uo_userobject.sru": 'forward\nglobal type uo_userobject from userobject\nend type\nend forward\n\nglobal type uo_userobject from userobject\ninteger width = 2267\ninteger height = 920\nlong backcolor = 67108864\nstring text = "none"\nlong tabtextcolor = 33554432\nlong picturemaskcolor = 536870912\nend type\nglobal uo_userobject uo_userobject\n\non uo_userobject.create\nend on\n\non uo_userobject.destroy\nend on\n\n',
  "uo_datawindow.srd": 'release 8;\ndatawindow(units=0 timer_interval=0 color=1073741824 processing=0 HTMLDW=no print.documentname="" print.orientation = 0 print.margin.left = 110 print.margin.right = 110 print.margin.top = 96 print.margin.bottom = 96 print.paper.source = 0 print.paper.size = 0 print.prompt=no print.buttons=no print.preview.buttons=no )\nheader(height=0 color="536870912" )\nsummary(height=0 color="536870912" )\nfooter(height=0 color="536870912" )\ndetail(height=892 color="536870912" )\ntable(column=(type=decimal(0) update=yes updatewhereclause=no key=no name=a9 dbname="name_5" initial="" validation="1=1" validationmsg="~"testerror~"" )\n column=(type=time update=yes updatewhereclause=no name=a8 key=no dbname="name_4"  initial="" validation="1=1" validationmsg="~"testerror~"")\n column=(type=date update=yes updatewhereclause=no name=a7 key=no dbname="name_3"  initial="" validation="1=1" validationmsg="~"testerror~"")\n column=(type=datetime update=yes updatewhereclause=no name=a6 key=no dbname="name_2"  initial="" validation="1=1" validationmsg="~"testerrorksss~"")\n column=(type=char(255) update=yes updatewhereclause=no name=a5 key=no dbname="name_1"  initial="" validation="1=1" validationmsg="~"testerror~"")\n column=(type=char(255) update=yes updatewhereclause=no name=a1 key=no dbname="a1"  initial="" validation="1=1" validationmsg="~"testerror~"")\n column=(type=char(255) update=yes updatewhereclause=no name=a2 key=no dbname="a2" values="\u591A\u9009\u6846	1/\u591A\u9009\u6846	0"  initial="" validation="1=1" validationmsg="~"testerror~"")\n column=(type=char(255) update=yes updatewhereclause=no name=a3 key=no dbname="a3" values="\u9009\u98791	1/\u9009\u98792	2/\u9009\u98793	3/"  initial="" validation="1=1" validationmsg="~"testerror~"")\n column=(type=char(255) update=yes updatewhereclause=no name=a4 key=no dbname="a4" values="\u4E0B\u62C91	1/\u4E0B\u62C92	2/\u4E0B\u62C93	3/"  initial="" validation="1=1" validationmsg="~"testerror~"")\n column=(type=char(3) update=yes updatewhereclause=yes name=a10 key=no dbname="name_6" initial="" validation="1=1" validationmsg="~"testerrorksss~"" )\n column=(type=long update=yes updatewhereclause=yes name=a11 key=no dbname="a11" initial="" validation="1=1" validationmsg="~"testerrorksss~"" )\n )\ncolumn(band=detail id=9 alignment="0" tag="" resizeable=0  moveable=0 tabsequence=40 border="0" color="33554432" x="814" y="60" height="76" width="645" format="[general]" html.valueishtml="0"  name=a4 visible="1" ddlb.limit=0 ddlb.allowedit=no ddlb.case=any ddlb.nilisnull=yes ddlb.useasborder=no ddlb.imemode=0  font.face="\u5B8B\u4F53" font.height="-10" font.weight="400"  font.family="2" font.pitch="2" font.charset="134" background.mode="1" background.color="536870912" height.autosize=no)\ntext(band=detail alignment="1" tag="" resizeable=0  moveable=0 text="A1:" border="0" color="33554432" x="82" y="80" height="60" width="119" html.valueishtml="0"  name=a1_t visible="1"  font.face="\u5B8B\u4F53" font.height="-10" font.weight="400"  font.family="0" font.pitch="2" font.charset="134" background.mode="1" background.color="536870912" )\ncolumn(band=detail id=6 alignment="0" tag="" resizeable=0  moveable=0 tabsequence=10 border="5" color="33554432" x="238" y="76" height="72" width="320" format="[general]" html.valueishtml="0"  name=a1 visible="1" edit.limit=0 edit.case=any edit.focusrectangle=no edit.autoselect=yes edit.autohscroll=yes edit.imemode=0  font.face="\u5B8B\u4F53" font.height="-10" font.weight="400"  font.family="2" font.pitch="2" font.charset="134" background.mode="1" background.color="536870912"  height.autosize=no)\ncolumn(band=detail id=7 alignment="1" tag="" resizeable=0  moveable=0 tabsequence=20 border="0" color="33554432" x="247" y="176" height="60" width="311" format="[general]" html.valueishtml="0"  name=a2 visible="1" checkbox.text="\u591A\u9009\u6846" checkbox.on="1" checkbox.off="0" checkbox.scale=no checkbox.threed=yes  font.face="\u5B8B\u4F53" font.height="-10" font.weight="400"  font.family="2" font.pitch="2" font.charset="134" background.mode="1" background.color="536870912"  height.autosize=no)\ncolumn(band=detail id=8 alignment="0" tag="" resizeable=0  moveable=0 tabsequence=30 border="0" color="33554432" x="64" y="280" height="216" width="695" format="[General]" html.valueishtml="0"  name=a3 visible="1" radiobuttons.columns=2 radiobuttons.scale=no radiobuttons.threed=yes  font.face="\u5B8B\u4F53" font.height="-10" font.weight="400"  font.family="2" font.pitch="2" font.charset="134" background.mode="1" background.color="536870912"  height.autosize=no)\ncolumn(band=detail id=5 alignment="0" tag="" resizeable=0  moveable=0 tabsequence=40 border="0" color="33554432" x="882" y="276" height="76" width="535" format="[general]" html.valueishtml="0"  name=a5 visible="1" dddw.name=dw dddw.displaycolumn=none dddw.datacolumn=none dddw.percentwidth=0 dddw.lines=0 dddw.limit=0 dddw.allowedit=no dddw.useasborder=yes dddw.autoretrieve=yes dddw.case=any dddw.imemode=0  font.face="\u5B8B\u4F53" font.height="-10" font.weight="400"  font.family="2" font.pitch="2" font.charset="134" background.mode="2" background.color="1073741824"  height.autosize=no)\ncompute(band=detail alignment="0" tag="" resizeable=0  moveable=0 expression="getrow()"border="0" color="33554432" x="873" y="428" height="60" width="256" format="[GENERAL]" html.valueishtml="0"  name=compute_1 visible="1"  font.face="\u5B8B\u4F53" font.height="-10" font.weight="400"  font.family="0" font.pitch="2" font.charset="134" background.mode="2" background.color="1073741824" )\ngroupbox(band=detail text="none"border="2" tag="" resizeable=0  moveable=0 color="33554432" x="2098" y="52" height="468" width="805"  name=gb_1 visible="1"  font.face="\u5B8B\u4F53" font.height="-10" font.weight="400"  font.family="0" font.pitch="2" font.charset="134" background.mode="2" background.color="1073741824" )\nbitmap(band=detail resizeable=0 tag="" moveable=0 filename="C:\\ProgramData\\360SD\\PopWndTrackerLog\\00010536-89ef872735968cb9805df210b2048472_SunloginClient-\u53F3\u4E0B\u89D2\u5F39\u7A97-20230607165442.bmp" x="2267" y="168" height="120" width="137" border="2"  name=p_1 visible="1" )\nline(band=detail resizeable=0 tag="" moveable=0 x1="3200" y1="160" x2="3337" y2="160"  name=l_1 visible="1" pen.style="0" pen.width="5" pen.color="33554432"  background.mode="2" background.color="1073741824" )\nellipse(band=detail resizeable=0 tag="" moveable=0 x="2985" y="220" height="44" width="50"  name=oval_1 visible="1" brush.hatch="6" brush.color="33554432" pen.style="0" pen.width="5" pen.color="1073741824"  background.mode="2" background.color="33554432" )\nrectangle(band=detail resizeable=0 tag="" moveable=0 x="3017" y="336" height="120" width="137"  name=r_1 visible="1" brush.hatch="6" brush.color="33554432" pen.style="0" pen.width="5" pen.color="1073741824"  background.mode="2" background.color="33554432" )\nroundrectangle(band=detail resizeable=0 tag="" moveable=0 ellipseheight="36" ellipsewidth="41"x="3241" y="336" height="120" width="137"  name=rr_1 visible="1" brush.hatch="6" brush.color="33554432" pen.style="0" pen.width="5" pen.color="1073741824"  background.mode="2" background.color="33554432" )\nbutton(band=detail resizeable=0 tag="" moveable=0 text="\u6309~"\u94AE"filename=""action="0" border="0" color="33554432" x="3003" y="476" height="120" width="320" vtextalign="0" htextalign="0"  name=b_1 visible="1"  font.face="\u5B8B\u4F53" font.height="-10" font.weight="400"  font.family="0" font.pitch="2" font.charset="134" background.mode="2" background.color="67108864" )\ncolumn(band=detail resizeable=0 tag="" moveable=0 id=4 alignment="0" tabsequence=50 border="0" color="33554432" x="1243" y="420" height="88" width="718" format="[shortdate] [time]" html.valueishtml="0"  name=a6 visible="1" editmask.autoskip=yes editmask.spin=yes editmask.mask="yyyy-mm-dd hh:mm:ss" editmask.imemode=0 editmask.spinincr=0 editmask.focusrectangle=no  font.face="\u5B8B\u4F53" font.height="-10" font.weight="400"  font.family="0" font.pitch="2" font.charset="134" background.mode="2" background.color="1073741824"  height.autosize=no)\ncolumn(band=detail resizeable=0 tag="" moveable=0 id=3 alignment="0" tabsequence=60 border="0" color="33554432" x="1243" y="564" height="88" width="416" format="[general]" html.valueishtml="0"  name=a7 visible="1" editmask.autoskip=yes editmask.spin=yes editmask.mask="yyyy-mm-dd" editmask.imemode=0 editmask.spinincr=0 editmask.focusrectangle=no  font.face="\u5B8B\u4F53" font.height="-10" font.weight="400"  font.family="0" font.pitch="2" font.charset="134" background.mode="2" background.color="1073741824"  height.autosize=no)\ncolumn(band=detail resizeable=0 tag="" moveable=0 id=2 alignment="0" tabsequence=70 border="0" color="33554432" x="1243" y="700" height="88" width="366" format="[time]" html.valueishtml="0"  name=a8 visible="1" editmask.autoskip=yes editmask.spin=yes editmask.mask="hh:mm:ss" editmask.imemode=0 editmask.spinincr=0 editmask.focusrectangle=no  font.face="\u5B8B\u4F53" font.height="-10" font.weight="400"  font.family="0" font.pitch="2" font.charset="134" background.mode="2" background.color="1073741824"  height.autosize=no)\ncolumn(band=detail resizeable=0 tag="" moveable=0 id=1 alignment="0" tabsequence=80 border="0" color="33554432" x="832" y="688" height="60" width="256" format="[general]" html.valueishtml="0"  name=a9 visible="1" editmask.mask="###,###.00" editmask.imemode=0 editmask.focusrectangle=no  font.face="\u5B8B\u4F53" font.height="-10" font.weight="400"  font.family="0" font.pitch="2" font.charset="134" background.mode="2" background.color="1073741824"  height.autosize=no)\ncolumn(band=detail id=10 alignment="0" tabsequence=50 border="5" color="0" x="2587" y="340" height="60" width="187" format="[general]" html.valueishtml="0"  name=a10 visible="1" editmask.mask="#####" editmask.imemode=0 editmask.focusrectangle=no  font.face="\u5B8B\u4F53" font.height="-10" font.weight="400"  font.family="0" font.pitch="2" font.charset="134" background.mode="0" background.color="1073741824"  height.autosize=no)\ncolumn(band=detail id=11 alignment="0" tabsequence=90 border="5" color="33554432" x="200" y="300" height="60" width="70" format="[general]" html.valueishtml="0"  name=a11 visible="1" editmask.mask="###,###" editmask.imemode=0 editmask.focusrectangle=no  font.face="\u5B8B\u4F53" font.height="-9" font.weight="400"  font.family="2" font.pitch="2" font.charset="134" background.mode="1" background.color="536870912"  height.autosize=no)\nhtmltable(border="1" )\nhtmlgen(clientevents="1" clientvalidation="1" clientcomputedfields="1" clientformatting="0" clientscriptable="0" generatejavascript="1" netscapelayers="0" )\n',
  "uo_commandbutton.sru": 'forward\nglobal type uo_commandbutton from commandbutton\nend type\nend forward\n\nglobal type uo_commandbutton from commandbutton\ninteger width = 457\ninteger height = 128\ninteger textsize = -12\ninteger weight = 400\nfontcharset fontcharset = ansi!\nfontpitch fontpitch = variable!\nfontfamily fontfamily = swiss!\nstring facename = "Arial"\nstring text = "uo_commandbutton"\nend type\nglobal uo_commandbutton uo_commandbutton\n\non uo_commandbutton.create\nend on\n\non uo_commandbutton.destroy\nend on\n\n',
  "uo_singlelineedit.sru": 'forward\nglobal type uo_singlelineedit from singlelineedit\nend type\nend forward\n\nglobal type uo_singlelineedit from singlelineedit\ninteger width = 457\ninteger height = 128\ninteger textsize = -12\ninteger weight = 400\nfontcharset fontcharset = ansi!\nfontpitch fontpitch = variable!\nfontfamily fontfamily = swiss!\nstring facename = "Arial"\nlong textcolor = 33554432\nborderstyle borderstyle = stylelowered!\nend type\nglobal uo_singlelineedit uo_singlelineedit\n\non uo_singlelineedit.create\nend on\n\non uo_singlelineedit.destroy\nend on\n\n',
  "uo_multilineedit.sru": 'forward\nglobal type uo_multilineedit from multilineedit\nend type\nend forward\n\nglobal type uo_multilineedit from multilineedit\ninteger width = 549\ninteger height = 452\ninteger textsize = -12\ninteger weight = 400\nfontcharset fontcharset = ansi!\nfontpitch fontpitch = variable!\nfontfamily fontfamily = swiss!\nstring facename = "Arial"\nlong textcolor = 33554432\nborderstyle borderstyle = stylelowered!\nend type\nglobal uo_multilineedit uo_multilineedit\n\non uo_multilineedit.create\nend on\n\non uo_multilineedit.destroy\nend on\n\n',
  "uo_statictext.sru": 'forward\nglobal type uo_statictext from statictext\nend type\nend forward\n\nglobal type uo_statictext from statictext\ninteger width = 457\ninteger height = 72\ninteger textsize = -12\ninteger weight = 400\nfontcharset fontcharset = ansi!\nfontpitch fontpitch = variable!\nfontfamily fontfamily = swiss!\nstring facename = "Arial"\nlong textcolor = 33554432\nlong backcolor = 67108864\nstring text = "uo_statictext"\nboolean focusrectangle = false\nend type\nglobal uo_statictext uo_statictext\n\non uo_statictext.create\nend on\n\non uo_statictext.destroy\nend on\n\n',
  "uo_checkbox.sru": 'forward\nglobal type uo_checkbox from checkbox\nend type\nend forward\n\nglobal type uo_checkbox from checkbox\ninteger width=549\ninteger height=60\ninteger textsize=-9\ninteger weight=400\nfontcharset fontcharset=gb2312charset!\nfontpitch fontpitch=variable!\nstring facename="\u5B8B\u4F53"\nlong textcolor=16711680\nlong backcolor=67108864\nstring text="uo_checkbox"\nboolean checked=TRUE\nend type\nglobal uo_checkbox uo_checkbox\n\non uo_checkbox.create\nend on\n\non uo_checkbox.destroy\nend on\n\n',
  "uo_radiobutton.sru": 'forward\nglobal type uo_radiobutton from radiobutton\nend type\nend forward\n\nglobal type uo_radiobutton from radiobutton\ninteger width = 1033\ninteger height = 76\ninteger taborder = 30\ninteger textsize = -11\ninteger weight = 400\nfontcharset fontcharset = ansi!\nfontpitch fontpitch = variable!\nfontfamily fontfamily = swiss!\nstring facename = "Arial"\nlong textcolor = 33554432\nlong backcolor = 16777215\nstring text = "uo_radiobutton"\nend type\nglobal uo_radiobutton uo_radiobutton\n\non uo_radiobutton.create\nend on\n\non uo_radiobutton.destroy\nend on\n\n',
  "uo_listbox.sru": 'forward\nglobal type uo_listbox from listbox\nend type\nend forward\n\nglobal type uo_listbox from listbox\ninteger width = 549\ninteger height = 452\ninteger textsize = -12\ninteger weight = 400\nfontcharset fontcharset = ansi!\nfontpitch fontpitch = variable!\nfontfamily fontfamily = swiss!\nstring facename = "Arial"\nlong textcolor = 33554432\nborderstyle borderstyle = stylelowered!\nend type\nglobal uo_listbox uo_listbox\n\non uo_listbox.create\nend on\n\non uo_listbox.destroy\nend on\n\n',
  "uo_dropdownlistbox.sru": 'forward\nglobal type uo_dropdownlistbox from dropdownlistbox\nend type\nend forward\n\nglobal type uo_dropdownlistbox from dropdownlistbox\ninteger width=1221\ninteger height=300\ninteger taborder=70\ninteger textsize=-9\ninteger weight=400\nfontcharset fontcharset=gb2312charset!\nfontpitch fontpitch=variable!\nstring facename="\u5B8B\u4F53"\nlong textcolor=33554432\nboolean sorted=FALSE\nstring item[] ={"uo_dropdownlistbox"}\nborderstyle borderstyle=stylelowered!\n\nend type\nglobal uo_dropdownlistbox uo_dropdownlistbox\n\non uo_dropdownlistbox.create\nend on\n\non uo_dropdownlistbox.destroy\nend on\n\n',
  "uo_datawindow.sru": 'forward\nglobal type uo_datawindow from datawindow\nend type\nend forward\n\nglobal type uo_datawindow from datawindow\ninteger width = 686\ninteger height = 400\nstring title = "none"\nboolean livescroll = true\nborderstyle borderstyle = stylelowered!\nend type\nglobal uo_datawindow uo_datawindow\n\non uo_datawindow.create\nend on\n\non uo_datawindow.destroy\nend on\n\n',
  "uo_tab.sru": 'forward\nglobal type uo_tab from tab\nend type\nend forward\n\nglobal type uo_tab from tab\ninteger width = 500\ninteger height = 500\ninteger textsize = -12\ninteger weight = 400\nfontcharset fontcharset = ansi!\nfontpitch fontpitch = variable!\nfontfamily fontfamily = swiss!\nstring facename = "Arial"\nlong backcolor = 67108864\nboolean raggedright = true\nboolean focusonbuttondown = true\ninteger selectedtab = 1\nend type\nglobal uo_tab uo_tab\n\non uo_tab.create\nend on\n\non uo_tab.destroy\nend on\n\n',
  "uo_treeview.sru": 'forward\nglobal type uo_treeview from treeview\nend type\nend forward\n\nglobal type uo_treeview from treeview\nstring tag = "uo_treeview"\ninteger width = 549\ninteger height = 452\ninteger textsize = -12\ninteger weight = 400\nfontcharset fontcharset = ansi!\nfontpitch fontpitch = variable!\nfontfamily fontfamily = swiss!\nstring facename = "Arial"\nlong textcolor = 33554432\nborderstyle borderstyle = stylelowered!\nlong picturemaskcolor = 536870912\nlong statepicturemaskcolor = 536870912\nend type\nglobal uo_treeview uo_treeview\n\non uo_treeview.create\nend on\n\non uo_treeview.destroy\nend on\n\n',
  "uo_groupbox.sru": 'forward\nglobal type uo_groupbox from groupbox\nend type\nend forward\n\nglobal type uo_groupbox from groupbox\ninteger width = 500\ninteger height = 180\ninteger taborder = 10\ninteger textsize = -10\ninteger weight = 400\nfontcharset fontcharset = gb2312charset!\nfontpitch fontpitch = variable!\nstring facename = "\u5B8B\u4F53"\nlong textcolor = 33554432\nlong backcolor = 67108864\nstring text = "uo_groupbox"\nend type\nglobal uo_groupbox uo_groupbox\n\non uo_groupbox.create\nend on\n\non uo_groupbox.destroy\nend on\n\n',
  "uo_picture.sru": 'forward\nglobal type uo_picture from picture\nend type\nend forward\n\nglobal type uo_picture from picture\ninteger width = 183\ninteger height = 128\nstring picturename = "uo_picture"\nboolean focusrectangle = false\nend type\nglobal uo_picture uo_picture\n\non uo_picture.create\nend on\n\non uo_picture.destroy\nend on\n\n',
  "uo_picturebutton.sru": 'forward\nglobal type uo_picturebutton from picturebutton\nend type\nend forward\n\nglobal type uo_picturebutton from picturebutton\ninteger width = 457\ninteger height = 252\ninteger textsize = -12\ninteger weight = 400\nfontcharset fontcharset = ansi!\nfontpitch fontpitch = variable!\nfontfamily fontfamily = swiss!\nstring facename = "Arial"\nboolean originalsize = true\nalignment htextalign = left!\nend type\nglobal uo_picturebutton uo_picturebutton\n\non uo_picturebutton.create\nend on\n\non uo_picturebutton.destroy\nend on\n\n'
};

// draft-libraries.js
var missing = (e) => e.code === "ENOENT";
var nameRE = /^[a-z_\u4e00-\u9fff][a-z0-9_\u4e00-\u9fff]{0,39}$/i;
function name(input, library2) {
  const raw = typeof input === "string" ? input.trim() : "";
  const value = library2 ? raw.replace(/\.pbl$/i, "") : raw;
  if (!nameRE.test(value) || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(value)) throw Error("\u540D\u79F0\u9650 1\u201340 \u4E2A\u5B57\u6BCD\u3001\u4E2D\u6587\u3001\u6570\u5B57\u6216\u4E0B\u5212\u7EBF\uFF0C\u4E0D\u80FD\u4EE5\u6570\u5B57\u5F00\u5934\uFF0C\u4E5F\u4E0D\u80FD\u4F7F\u7528\u7CFB\u7EDF\u4FDD\u7559\u540D\u3002");
  return value.toLowerCase() + (library2 ? ".pbl" : "");
}
async function safeDir(path) {
  const st = await lstat(path);
  if (!st.isDirectory() || relative(path, await realpath(path)) !== "") throw Error("\u8349\u7A3F\u8DEF\u5F84\u4E0D\u662F\u666E\u901A\u76EE\u5F55\uFF0C\u6216\u7ECF\u8FC7\u91CD\u5B9A\u5411\u3002");
}
async function directory(project, create = false) {
  if (!Number.isSafeInteger(project.pbVersion) || project.pbVersion < 1) throw Error("\u8BF7\u5148\u8BBE\u7F6E\u5DE5\u7A0B PB \u7248\u672C\u3002");
  const root = resolve3(project.root);
  await safeDir(root);
  let path = root;
  for (const part of [".world-pbl-drafts", String(project.pbVersion)]) {
    path = join5(path, part);
    if (create) await mkdir2(path).catch((e) => {
      if (e.code !== "EEXIST") throw e;
    });
    await safeDir(path);
  }
  return path;
}
async function listDrafts(project) {
  if (!Number.isSafeInteger(project.pbVersion) || project.pbVersion < 1) return [];
  try {
    const dir = await directory(project);
    return (await readdir2(dir, { withFileTypes: true })).filter((e) => e.isFile() && /\.pbl$/i.test(e.name) && nameRE.test(e.name.slice(0, -4))).map((e) => e.name).sort();
  } catch (e) {
    if (missing(e)) return [];
    throw e;
  }
}
var stamp2 = (st) => `${st.dev}:${st.ino}:${st.size}:${st.mtimeNs}:${st.ctimeNs}`;
async function inspect(path, signal) {
  const before = await lstat(path, { bigint: true });
  if (!before.isFile() || before.nlink !== 1n) throw Error("\u8349\u7A3F\u5E93\u4E0D\u662F\u72EC\u7ACB\u7684\u666E\u901A\u6587\u4EF6\u3002");
  const file = await open2(path, "r");
  try {
    const io = {
      stat: async () => {
        const st = await file.stat({ bigint: true });
        return { type: "file", size: Number(st.size), version: stamp2(st) };
      },
      readByteRange: async (_, { offset, length }) => {
        const b = Buffer.alloc(length);
        const { bytesRead } = await file.read(b, 0, length, offset);
        return b.subarray(0, bytesRead);
      }
    };
    const index = await openLibrary2(io, { displayPath: basename3(path) }, { FsError: Error, maxIndexNodes: 4096, maxEntries: 2e4 }, signal);
    if (index.version !== stamp2(before)) throw Error("\u8349\u7A3F\u5E93\u5DF2\u53D8\u5316\uFF0C\u8BF7\u5237\u65B0\u3002");
    return { objects: [...index.entries.keys()].sort(), version: index.version };
  } finally {
    await file.close();
  }
}
async function draftInfo(project, library2, signal) {
  const path = join5(await directory(project), name(library2, true));
  return { ...await inspect(path, signal), path };
}
async function editDraft(op, project, payload, exe, execute, signal) {
  if (process.platform !== "win32") throw Error("\u521B\u5EFA\u548C\u7F16\u8BD1 PBL \u9700\u8981 Windows PB \u8FD0\u884C\u73AF\u5883\u3002");
  const create = op === "draft-create", replace = op === "draft-save", library2 = name(payload.library, true);
  const tpl = payload.template;
  if (!create && !replace && (typeof tpl !== "string" || !Object.hasOwn(draft_bodies_default, tpl))) throw Error("\u8BF7\u9009\u62E9\u5185\u7F6E\u6A21\u677F\u3002");
  const ext = create ? "" : extname2(replace ? payload.object : tpl).toLowerCase();
  const object = create ? null : name(replace ? basename3(payload.object, extname2(payload.object)) : payload.object, false);
  if (replace && !/^\.sr[adfmqsuwpjx]$/i.test(ext)) throw Error("\u4E0D\u662F\u8349\u7A3F\u5E93\u5BF9\u8C61\u3002");
  const objectFile = create ? null : object + ext;
  const dir = await directory(project, create), path = join5(dir, library2);
  const before = create ? null : await inspect(path, signal);
  if (create && await lstat(path).catch((e) => {
    if (!missing(e)) throw e;
  })) throw Error("\u540C\u540D\u8349\u7A3F\u5E93\u5DF2\u5B58\u5728\uFF0C\u4E0D\u4F1A\u8986\u76D6\u3002");
  if (replace) {
    if (!before.objects.includes(objectFile)) throw Error("\u8349\u7A3F\u5BF9\u8C61\u5DF2\u4E0D\u5B58\u5728\u3002");
    await payload.verify();
  } else if (before?.objects.some((entry) => entry.slice(0, -4).toLowerCase() === object)) throw Error("\u5E93\u5185\u5DF2\u6709\u540C\u540D\u5BF9\u8C61\uFF0C\u4E0D\u4F1A\u8986\u76D6\u3002");
  const temp = await mkdtemp2(join5(dir, ".compile-")), staged = join5(temp, "draft.pbl");
  try {
    let result;
    if (create) result = await execute([exe, "pbl", "create", staged, "--pb-version", String(project.pbVersion)], temp);
    else {
      await copyFile(path, staged);
      const src = join5(temp, objectFile);
      const body = replace ? payload.content : `$PBExportHeader$${objectFile}\r
` + draft_bodies_default[tpl].replaceAll(tpl.slice(0, -4), object);
      await writeFile2(src, body.replace(/\r?\n/g, "\r\n"), { flag: "wx" });
      result = await execute([exe, "pbl", "import", staged, src, "--pb-version", String(project.pbVersion), "--ensure-runtime"], temp);
    }
    if (!result.success) throw Error(result.output || `PBORCA \u9000\u51FA\u7801 ${result.exitCode}`);
    const { objects } = await inspect(staged, signal);
    const indexed = new Set(objects);
    if (create ? objects.length !== 0 : !indexed.has(objectFile) || objects.length !== before.objects.length + (replace ? 0 : 1) || !before.objects.every((o) => indexed.has(o))) throw Error("\u7F16\u8BD1\u56DE\u8BFB\u6821\u9A8C\u5931\u8D25\uFF0C\u672A\u5199\u5165\u8349\u7A3F\u5E93\u3002");
    if (replace) await payload.verify();
    signal.throwIfAborted();
    await safeDir(dir);
    if (create) await link(staged, path).catch((e) => {
      if (e.code === "EEXIST") throw Error("\u540C\u540D\u8349\u7A3F\u5E93\u5DF2\u5B58\u5728\uFF0C\u4E0D\u4F1A\u8986\u76D6\u3002");
      throw e;
    });
    else {
      if (stamp2(await lstat(path, { bigint: true })) !== before.version) throw Error("\u7F16\u8BD1\u671F\u95F4\u8349\u7A3F\u5E93\u5DF2\u53D8\u5316\uFF0C\u8BF7\u5237\u65B0\u3002");
      await rename2(staged, path);
    }
    return { library: library2, objects };
  } finally {
    if (dirname4(temp) === dir && relative(temp, await realpath(temp)) === "") await rm2(temp, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  }
}

// package-service.js
var MAX_LOCK = 8 * 1024 * 1024;
var key2 = (path) => process.platform === "win32" ? resolve4(path).toLowerCase() : resolve4(path);
var registered = (fs) => Object.getOwnPropertyDescriptor(fs, /* @__PURE__ */ Symbol.for("@local/dsh-pbnpm/filesystem"))?.value?.records;
var plainName = /^[\p{L}\p{N}_][\p{L}\p{N}_. +@-]*$/u;
async function readLock(dir, fileOwner) {
  const path = join6(dir, "pbnpm.lock");
  let handle;
  try {
    if (!(await lstat2(path)).isFile()) throw Error("pbnpm.lock \u4E0D\u662F\u666E\u901A\u6587\u4EF6\u3002");
    handle = await open3(path, "r");
    const { size } = await handle.stat();
    if (size > MAX_LOCK) throw Error("pbnpm.lock \u8D85\u8FC7 8 MiB\uFF0C\u8BF7\u68C0\u67E5\u5B89\u88C5\u8BB0\u5F55\u3002");
    const buffer = Buffer.alloc(size);
    let pos = 0;
    while (pos < size) {
      const { bytesRead } = await handle.read(buffer, pos, size - pos, pos);
      if (!bytesRead) break;
      pos += bytesRead;
    }
    const bytes = buffer.subarray(0, pos);
    let text;
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      text = new TextDecoder("gbk").decode(bytes);
    }
    const packages = [];
    let row;
    for (const raw of text.split("\n")) {
      const line = raw.trim();
      if (line.startsWith("[")) {
        const name3 = /^\[package (.+)\]$/.exec(line)?.[1]?.trim();
        row = name3 ? { name: name3, tag: "", pbVersion: "", dependencies: [] } : null;
        if (row) {
          if (packages.length >= 1e4) throw Error("\u5B89\u88C5\u8BB0\u5F55\u8D85\u8FC7 10000 \u6761\uFF0C\u8BF7\u68C0\u67E5 pbnpm.lock\u3002");
          packages.push(row);
        }
      } else if (row) {
        const eq = line.indexOf("=");
        if (eq < 1) continue;
        const field = line.slice(0, eq).trim(), value = line.slice(eq + 1).trim();
        if (field === "tag") row.tag = value;
        if (field === "pb_version") row.pbVersion = value;
        if (field === "dependencies") row.dependencies = value.split(";").map((s) => s.trim()).filter(Boolean);
        if (fileOwner === row.name && field === "files") row.files = value.split(";").map((s) => s.trim()).filter(Boolean);
      }
    }
    return packages;
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  } finally {
    await handle?.close();
  }
}
function sourceValue(input) {
  if (typeof input !== "string" || !input.trim() || input.length > 2048) throw Error("\u8BF7\u8F93\u5165\u5305\u540D\u3001HTTP(S) \u4ED3\u5E93 URL \u6216\u672C\u5730\u8DEF\u5F84\u3002");
  const value = input.trim();
  if (/^https?:\/\//i.test(value)) {
    const url = new URL(value);
    if (!url.username && !url.password && /^[\w.:/\-~@\p{L}\p{N}]+$/u.test(value)) return value;
    throw Error("\u8BF7\u4F7F\u7528\u4E0D\u542B\u51ED\u636E\u3001\u67E5\u8BE2\u53C2\u6570\u6216\u7279\u6B8A\u5B57\u7B26\u7684\u4ED3\u5E93 URL\u3002");
  }
  if (/^[-.]$|^-|^[\w+.-]+:\/\//.test(value) || /[\x00-\x1f"<>|;&`$%!^*?]/.test(value)) throw Error("\u65E0\u6548\u7684\u5305\u540D\u6216\u672C\u5730\u8DEF\u5F84\u3002");
  return value;
}
async function checkRemoval(dir, target, name3) {
  const entry = (await readLock(dir, name3)).find((row) => row.name === name3);
  if (!entry) throw Error("\u8BE5\u5305\u5DF2\u4E0D\u5728\u5B89\u88C5\u8BB0\u5F55\u4E2D\uFF0C\u8BF7\u5237\u65B0\u3002");
  const checked = /* @__PURE__ */ new Set();
  const local = async (file) => {
    if (isAbsolute4(file) || win322.isAbsolute(file) || /[:\x00-\x1f]/.test(file) || file.split(/[\\/]/).some((s) => s === "..")) throw Error("\u5B89\u88C5\u8BB0\u5F55\u5305\u542B\u4E0D\u5B89\u5168\u7684\u6587\u4EF6\u8DEF\u5F84\u3002");
    const path = resolve4(dir, file), rel = relative2(dir, path);
    if (!rel || rel.startsWith("..") || isAbsolute4(rel) || [target, join6(dir, "pbnpm.lock")].some((p) => key2(p) === key2(path))) throw Error("\u5B89\u88C5\u8BB0\u5F55\u6307\u5411\u5DE5\u7A0B\u76EE\u5F55\u6216\u5DE5\u7A0B\u6587\u4EF6\uFF0C\u4E0D\u80FD\u5378\u8F7D\u3002");
    for (let p = path; key2(p) !== key2(dir) && !checked.has(key2(p)); p = dirname5(p)) {
      checked.add(key2(p));
      try {
        if ((await lstat2(p)).isSymbolicLink()) throw Error("\u5B89\u88C5\u8BB0\u5F55\u7ECF\u8FC7\u7B26\u53F7\u94FE\u63A5\uFF0C\u4E0D\u80FD\u5378\u8F7D\u3002");
      } catch (e) {
        if (e.code !== "ENOENT") throw e;
      }
    }
  };
  for (const file of /* @__PURE__ */ new Set([...entry.files || [], `pbl_modules/.${name3}_sources`])) await local(file);
}
async function run(ctx, argv, cwd, signal, policy, env) {
  if (policy.mode !== "danger-full-access") {
    const sandbox = ctx.get("sandbox");
    if (!sandbox?.confine) throw Error("\u5F53\u524D\u5BBF\u4E3B\u65E0\u6CD5\u5728\u4F1A\u8BDD\u7684\u53EF\u5199\u8303\u56F4\u5185\u8FD0\u884C pbnpm\u3002");
    argv = (await sandbox.confine(argv, policy, signal)).argv;
  }
  const subprocess = ctx.get("subprocess");
  if (!subprocess) throw Error("\u5BBF\u4E3B\u672A\u63D0\u4F9B\u8FDB\u7A0B\u670D\u52A1\u3002");
  const handle = subprocess.spawn({ argv, cwd, signal, env, graceMs: 1500, stdio: { stdin: "ignore", stdout: "pipe", stderr: "pipe" } });
  const tails = [handle.stdout, handle.stderr].map((stream) => {
    let tail = "";
    const decoder2 = new TextDecoder(process.platform === "win32" ? "gbk" : "utf-8");
    stream?.on("data", (chunk) => {
      tail = (tail + decoder2.decode(chunk, { stream: true })).slice(-4096);
    });
    return () => (tail + decoder2.decode()).trim();
  });
  try {
    const outcome = await handle.done;
    signal.throwIfAborted();
    return { success: outcome.exitCode === 0 && !outcome.signal, output: tails.map((read) => read()).filter(Boolean).join("\n"), exitCode: outcome.exitCode };
  } finally {
    handle.terminate();
    await handle.waitForExit();
  }
}
function createPackageService(ctx, { roots, sessionOf, toolDirs, writableRoots }) {
  const locks = /* @__PURE__ */ new Set(), lifetime = new AbortController();
  return {
    dispose() {
      lifetime.abort();
    },
    // Only the editor can submit a replacement; draft-save is NOT an RPC endpoint.
    async saveSource(request2) {
      const { path, sessionId, expectedVersion, content, signal } = request2;
      const match = /^(.+\.workspace)[\\/]\.world-pbl-drafts[\\/](\d+)[\\/]([^\\/]+\.pbl)[\\/]([^\\/]+\.sr[a-z])$/i.exec(path);
      if (!match) return roots.saveSource(request2);
      const [, root, version, library2, object] = match;
      const target = await ctx.fs.resolve(path, { signal });
      const verify = async () => {
        if (!expectedVersion || (await ctx.fs.stat(target, signal))?.version !== expectedVersion) throw Error("\u8349\u7A3F\u5BF9\u8C61\u5DF2\u53D8\u5316\uFF0C\u8BF7\u91CD\u65B0\u6253\u5F00\u518D\u4FDD\u5B58\u3002");
      };
      return this.call("draft-save", { sessionId, root, expectedVersion: Number(version), library: library2, object, content, verify, target }, signal);
    },
    async call(op, payload, signal) {
      const session = await sessionOf(payload, signal, "WORLD_PB_PACKAGES", op === "list" || op === "draft-info");
      const project = await roots.project(payload.root, signal);
      if (!project || !["pbt", "exe"].includes(project.kind)) throw Error("\u8BF7\u9009\u62E9\u5DF2\u767B\u8BB0\u7684 PBT \u6216 EXE \u5DE5\u7A0B\u3002");
      const target = project.pbtPath, dir = await realpath2(dirname5(target)), version = project.pbVersion;
      const records = registered(ctx.fs), owner = records?.get(project.plugin)?.config.projects;
      if (op === "list") {
        const others = /* @__PURE__ */ new Set();
        for (const plugin of ["pbnpm", "pbnpm-pbd"]) {
          const store = records?.get(plugin)?.config.projects;
          for (const item of store?.list?.() || [])
            if (key2(dirname5(item.pbtPath)) === key2(dir) && key2(item.pbtPath) !== key2(target)) others.add(basename4(item.pbtPath));
        }
        const [packages, drafts] = await Promise.all([readLock(dir), listDrafts(project)]);
        return { packages, drafts, sharedWith: [...others], target, pbVersion: version };
      }
      if (op === "draft-info") return draftInfo(project, payload.library, signal);
      const editing = op === "draft-create" || op === "draft-add" || op === "draft-save";
      if (!editing && op !== "draft-install" && op !== "install" && op !== "uninstall") throw Error("\u672A\u77E5\u5305\u64CD\u4F5C\u3002");
      if (op !== "draft-save" && payload.expectedTarget !== target || payload.expectedVersion !== version || !Number.isInteger(version) || version < 1) throw Error("\u76EE\u6807\u5DE5\u7A0B\u6216 PB \u7248\u672C\u5DF2\u53D8\u5316\uFF0C\u8BF7\u5237\u65B0\u540E\u91CD\u65B0\u786E\u8BA4\u3002");
      if (!owner?.at(project.root)) throw Error(`\u8BF7\u5148\u542F\u7528\u767B\u8BB0\u6B64\u5DE5\u7A0B\u7684 ${project.plugin} \u63D2\u4EF6\u3002`);
      const policy = ctx.sandboxPolicy.resolve({ session });
      if (policy.mode !== "danger-full-access") {
        if (policy.mode !== "workspace-write") throw Error("\u539F\u5DE5\u7A0B\u76EE\u5F55\u4E0D\u5728\u4F1A\u8BDD\u53EF\u5199\u8303\u56F4\u5185\uFF08\u53EA\u8BFB\uFF09\u3002");
        const allowed = await Promise.all(writableRoots(policy).map((p) => ctx.fs.resolve(p, { signal })));
        const folder = await ctx.fs.resolve(editing ? project.root : dir, { signal });
        if (!allowed.some((p) => ctx.fs.contains(p, folder))) throw Error(editing ? "\u8349\u7A3F\u5DE5\u4F5C\u7A7A\u95F4\u4E0D\u5728\u4F1A\u8BDD\u53EF\u5199\u8303\u56F4\u5185\u3002" : "\u539F\u5DE5\u7A0B\u76EE\u5F55\u4E0D\u5728\u4F1A\u8BDD\u53EF\u5199\u8303\u56F4\u5185\u3002");
      }
      if (key2(await realpath2(target)) !== key2(target) || !(await stat2(target)).isFile()) throw Error("\u767B\u8BB0\u7684\u5DE5\u7A0B\u6587\u4EF6\u5DF2\u79FB\u52A8\u6216\u88AB\u91CD\u5B9A\u5411\u3002");
      const id = key2(dir);
      if (locks.has(id)) throw Error("\u6B64\u76EE\u5F55\u6B63\u5728\u5B89\u88C5\u6216\u5378\u8F7D\u5305\uFF0C\u8BF7\u7A0D\u540E\u5237\u65B0\u3002");
      locks.add(id);
      try {
        let value = editing || op === "draft-install" ? null : sourceValue(payload.value);
        if (op === "uninstall") {
          if (!plainName.test(value)) throw Error("\u8BF7\u9009\u62E9\u6709\u6548\u7684\u5DF2\u5B89\u88C5\u5305\u540D\u3002");
          await checkRemoval(dir, target, value);
        }
        const tool = process.platform === "win32" ? "pbnpm.exe" : "pbnpm";
        let exe;
        for (const bin of toolDirs()) {
          const path = join6(bin, tool);
          if ((await stat2(path).catch(() => null))?.isFile()) {
            exe = path;
            break;
          }
        }
        if (!exe) throw Error("\u672A\u627E\u5230 pbnpm\uFF0C\u8BF7\u5B89\u88C5\u5305\u542B pbnpm CLI \u7684\u63D2\u4EF6\u3002");
        const active = AbortSignal.any([lifetime.signal, AbortSignal.timeout(10 * 60 * 1e3), ...signal ? [signal] : []]);
        const execute = (argv, cwd) => run(ctx, argv, cwd, active, policy, { TEMP: cwd, TMP: cwd });
        if (editing) {
          const result = await editDraft(op, project, payload, exe, execute, active);
          if (op !== "draft-save") return result;
          const stat5 = await ctx.fs.stat(payload.target, active), after = await ctx.fs.readText(payload.target, active);
          if (!stat5 || stat5.version !== (await ctx.fs.stat(payload.target, active))?.version) throw Error("\u8349\u7A3F\u5DF2\u53D8\u5316\uFF0C\u8BF7\u91CD\u65B0\u6253\u5F00\u3002");
          return { after, version: stat5.version };
        }
        if (op === "draft-install") {
          const draft = await draftInfo(project, payload.library, active);
          if (!draft.objects.length) throw Error("\u7A7A\u5E93\u4E0D\u80FD\u5B89\u88C5\uFF0C\u8BF7\u5148\u6DFB\u52A0\u6A21\u677F\u5BF9\u8C61\u3002");
          if (draft.version !== payload.draftVersion) throw Error("\u786E\u8BA4\u540E\u8349\u7A3F\u5DF2\u53D8\u5316\uFF0C\u8BF7\u5C55\u5F00\u8349\u7A3F\u91CD\u65B0\u786E\u8BA4\u3002");
          value = draft.path;
          op = "install";
          const stem = basename4(value, ".pbl").toLowerCase();
          if ((await readLock(dir)).some((p) => p.name.toLowerCase() === stem) || project.libraryNames?.some((n) => n.toLowerCase() === stem + ".pbl") || await lstat2(join6(dir, "pbl_modules", basename4(value))).catch((e) => {
            if (e.code !== "ENOENT") throw e;
          })) throw Error("\u5DE5\u7A0B\u4E2D\u5DF2\u6709\u540C\u540D\u5E93\u6216\u5305\uFF0C\u4E0D\u4F1A\u8986\u76D6\u3002");
        }
        return await run(ctx, [exe, op, value, ...op === "install" ? ["--pb", String(version)] : ["--yes"], project.kind === "exe" ? "--exe" : "--pbt", target], dir, active, policy);
      } finally {
        locks.delete(id);
      }
    }
  };
}

// other-files.js
import { readdir as readdir3, realpath as realpath3 } from "node:fs/promises";
import { dirname as dirname6, isAbsolute as isAbsolute5, join as join7, relative as relative3, resolve as resolve5, sep } from "node:path";
var fold = (s) => process.platform === "win32" ? s.toLowerCase() : s;
var key3 = (p) => fold(resolve5(p));
var internal = (name3) => /^(?:\.world-pbl-drafts|\.pbnpm(?:-pbd)?-project\.json)$/iu.test(name3);
var contains = (parent, path) => {
  const rel = relative3(parent, path);
  return !isAbsolute5(rel) && rel !== ".." && !rel.startsWith(".." + sep);
};
function createOtherFiles({ roots, sessionOf }) {
  return { async call(op, payload, signal) {
    if (op !== "other-files") throw Error("\u672A\u77E5\u6587\u4EF6\u5206\u7C7B\u3002");
    await sessionOf(payload, signal, "WORLD_PB_SESSION", true);
    const p = await roots.project(payload.root, signal);
    if (!p) throw Error("\u672A\u627E\u5230\u5DF2\u767B\u8BB0\u7684 PB \u5DE5\u7A0B\u3002");
    const workspace = resolve5(p.root), original = dirname6(p.pbtPath);
    const excluded = new Set([p.pbtPath, ...p.mounts.map((m) => m.path)].map(key3));
    const targets = [{ dir: workspace, origin: "\u5DE5\u4F5C\u7A7A\u95F4" }];
    if (key3(workspace) !== key3(original)) targets.push({ dir: original, origin: "\u5DE5\u7A0B\u76EE\u5F55" });
    targets.sort((a, b) => b.dir.length - a.dir.length);
    const rootPaths = new Set(targets.map((t) => key3(t.dir)));
    async function one(base, dir) {
      const parts = relative3(base.dir, dir).split(sep).filter(Boolean);
      if (parts.some(internal) || parts.some((_, i) => excluded.has(key3(resolve5(base.dir, ...parts.slice(0, i + 1)))))) throw Error("\u8BE5\u76EE\u5F55\u4E0D\u5C5E\u4E8E\u5176\u4ED6\u6587\u4EF6\u3002");
      const path = await realpath3(dir);
      if (parts.length && fold(relative3(await realpath3(base.dir), path)) !== fold(relative3(base.dir, dir))) throw Error("\u4E0D\u5C55\u5F00\u91CD\u5B9A\u5411\u7684\u76EE\u5F55\u3002");
      signal?.throwIfAborted();
      const children = await readdir3(path, { withFileTypes: true });
      return children.flatMap((item) => {
        if (internal(item.name) || !(item.isFile() || item.isDirectory())) return [];
        const file = join7(dir, item.name), id = key3(file);
        if (excluded.has(id) || rootPaths.has(id)) return [];
        return [{ name: item.name, type: item.isDirectory() ? "directory" : "file", path: file, origin: base.origin }];
      });
    }
    let entries;
    if (payload.directory == null || payload.directory === "") {
      entries = (await Promise.all(targets.map((base) => one(base, base.dir)))).flat();
      const seen = /* @__PURE__ */ new Set(), duplicate = /* @__PURE__ */ new Set();
      for (const e of entries) {
        const n = fold(e.name);
        if (seen.has(n)) duplicate.add(n);
        seen.add(n);
      }
      for (const e of entries) if (duplicate.has(fold(e.name))) e.note = e.origin;
    } else {
      const dir = payload.directory, base = typeof dir === "string" && isAbsolute5(dir) && targets.find((t) => contains(t.dir, dir));
      if (!base) throw Error("\u53EA\u80FD\u5217\u51FA\u5F53\u524D\u5DE5\u7A0B\u548C\u5DE5\u4F5C\u7A7A\u95F4\u5185\u7684\u76EE\u5F55\u3002");
      entries = await one(base, resolve5(dir));
    }
    signal?.throwIfAborted();
    entries.sort((a, b) => a.type === b.type ? a.name.localeCompare(b.name) || a.path.localeCompare(b.path) : a.type === "directory" ? -1 : 1);
    return { entries };
  } };
}

// project-roots.js
import { execFile as execFile3 } from "node:child_process";
import { promisify as promisify4 } from "node:util";

// source-mirror.js
import { execFile as execFile2 } from "node:child_process";
import { randomUUID as randomUUID3 } from "node:crypto";
import { constants } from "node:fs";
import { copyFile as copyFile2, lstat as lstat3, mkdir as mkdir3, open as open4, readFile as readFile3, realpath as realpath4, rename as rename3, unlink } from "node:fs/promises";
import { basename as basename5, dirname as dirname7, isAbsolute as isAbsolute6, join as join8, relative as relative4, sep as sep2 } from "node:path";
import { promisify as promisify3 } from "node:util";
var exec2 = promisify3(execFile2);
var same = (a, b) => relative4(a, b) === "";
var inside = (root, path) => {
  const rel = relative4(root, path);
  return !isAbsolute6(rel) && rel !== ".." && !rel.startsWith(`..${sep2}`);
};
var git = (cwd, args, signal) => exec2("git", args, {
  cwd,
  signal,
  windowsHide: true,
  timeout: 4e3,
  env: { ...process.env, LC_ALL: "C", GIT_OPTIONAL_LOCKS: "0" }
});
async function info(path) {
  try {
    return await lstat3(path, { bigint: true });
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    return null;
  }
}
async function sourceDirectory(project, fs) {
  if (project?.kind !== "pbt") return null;
  const projectDir = dirname7(project.pbtPath), registeredSrc = join8(projectDir, "src");
  if (fs.processPathFromHostPath?.(registeredSrc) !== registeredSrc) return null;
  try {
    const src = join8(await realpath4(projectDir), "src");
    return (await lstat3(src)).isDirectory() ? src : null;
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    return null;
  }
}
async function gitRepository(src, signal) {
  let root;
  try {
    root = await realpath4((await git(src, ["rev-parse", "--show-toplevel"], signal)).stdout.trimEnd());
  } catch (error) {
    signal?.throwIfAborted();
    if (error.code === "ENOENT" || /not a git repository|must be run in a work tree/i.test(error.stderr)) return null;
    throw error;
  }
  if (!inside(root, src)) return null;
  if (!same(root, src)) {
    let ignored = true;
    try {
      await git(src, ["check-ignore", "--quiet", "--", "."], signal);
    } catch (error) {
      if (error.code !== 1) throw error;
      ignored = false;
    }
    if (ignored && !(await git(src, ["ls-files", "--cached", "--", "."], signal)).stdout) return null;
  }
  return { root, src };
}
async function sourceRepository(project, fs, signal) {
  const src = await sourceDirectory(project, fs);
  return src && gitRepository(src, signal);
}
var decoder = new TextDecoder("gbk", { fatal: true });
var leaf2 = /^[^<>:"/\\|?*\x00-\x1f]+\.sr[adfmqsuwpjx]$/iu;
var library = /^[^<>:"/\\|?*\x00-\x1f]+\.pbl$/iu;
var stamp3 = (st) => st && `${st.dev}:${st.ino}:${st.size}:${st.mtimeNs}:${st.ctimeNs}`;
async function saveProjectSource({ path, beforeSource, content, policy, signal, write }, { fs, project, writableRoots }) {
  const object = basename5(path), parent = dirname7(path), lib = basename5(parent);
  if (!leaf2.test(object) || !library.test(lib)) return write();
  const registered2 = await project(dirname7(parent), signal);
  const name3 = registered2?.libraryNames.find((n) => n.toLowerCase() === lib.toLowerCase());
  if (!name3 || registered2.kind !== "pbt") return write();
  const src = await sourceDirectory(registered2, fs);
  if (!src) return write();
  const dir = join8(src, name3), target = join8(dir, object);
  const parentInfo = await info(dir);
  const creating = beforeSource === null;
  if (!parentInfo && !creating) return write();
  if (parentInfo && !parentInfo.isDirectory()) throw new Error(`\u6E90\u7801\u5E93\u4E0D\u662F\u666E\u901A\u76EE\u5F55\uFF1A${dir}`);
  const before = parentInfo && await info(target);
  if (!before && !creating || !await gitRepository(src, signal)) return write();
  const checkDirectory = async () => {
    if (!same(await realpath4(dir), dir)) throw new Error(`\u6E90\u7801\u5E93\u76EE\u5F55\u4E0D\u80FD\u7ECF\u7531\u94FE\u63A5\u91CD\u5B9A\u5411\uFF1A${dir}`);
  };
  if (parentInfo) await checkDirectory();
  else if (!same(await realpath4(src), src)) throw new Error(`\u6E90\u7801\u76EE\u5F55\u4E0D\u80FD\u7ECF\u7531\u94FE\u63A5\u91CD\u5B9A\u5411\uFF1A${src}`);
  if (before && (!before.isFile() || before.size > 16n * 1024n * 1024n)) throw new Error(`\u4E0D\u80FD\u8986\u76D6\u6B64\u6E90\u7801\u6587\u4EF6\uFF1A${target}`);
  const raw = before ? await readFile3(target, { signal }) : Buffer.alloc(0);
  if (raw.subarray(0, 3).equals(Buffer.from([239, 187, 191])) || raw.includes(0) || raw[0] === 255 && raw[1] === 254 || raw[0] === 254 && raw[1] === 255) return write();
  let previous;
  try {
    previous = decoder.decode(raw);
  } catch {
    return write();
  }
  const eol = previous.match(/\r\n|\n|\r/u)?.[0] || "\r\n";
  const headers = /^(?:\$PBExport(?:Header|Comments)\$[^\r\n]*(?:\r\n|\r|\n))+/iu;
  const header = previous.match(headers)?.[0] || "";
  const exported = (source) => encodeGbk((header && !headers.test(source) ? header : "") + source.replace(/\r\n?|\n/gu, eol));
  const body = (text) => text.replace(headers, "").replace(/\r\n?/g, "\n");
  const matchesPbl = !before || !creating && body(previous) === body(beforeSource) || body(previous) === body(content);
  if (!matchesPbl && raw.some((byte) => byte >= 128)) {
    try {
      new TextDecoder("utf-8", { fatal: true }).decode(raw);
      return write();
    } catch {
    }
  }
  if (policy?.mode !== "danger-full-access" && !(policy?.mode === "workspace-write" && writableRoots(policy).some((root) => inside(root, target)))) {
    throw new Error(`Git \u6E90\u7801\u4E0D\u5728\u4F1A\u8BDD\u53EF\u5199\u76EE\u5F55\u5185\uFF1A${target}`);
  }
  if (!matchesPbl) {
    if (creating) throw new Error(`\u65B0 PBL \u5BF9\u8C61\u4E0E\u5DF2\u6709\u7684 Git \u6E90\u6587\u4EF6\u4E0D\u4E00\u81F4\uFF0C\u8BF7\u5148\u6838\u5BF9\uFF1A${target}`);
    const { stdout } = await git(dir, ["--literal-pathspecs", "status", "--porcelain", "--untracked-files=all", "--", object], signal);
    if (stdout) throw new Error(`Git \u6E90\u6587\u4EF6\u542B\u6709\u4E0E PBL \u4E0D\u4E00\u81F4\u7684\u672C\u5730\u4FEE\u6539\uFF0C\u8BF7\u5148\u6838\u5BF9\uFF1A${target}`);
  }
  const bytes = exported(content);
  const temp = join8(dir, `.world-pb-${randomUUID3()}.tmp`);
  let file, saved, renamed = false;
  try {
    if (parentInfo) file = await open4(temp, "wx", before ? Number(before.mode & 0o777n) : 438);
    saved = await write();
    if (!file) {
      if (!same(await realpath4(src), src)) throw new Error(`\u6E90\u7801\u76EE\u5F55\u5DF2\u88AB\u91CD\u5B9A\u5411\uFF1A${src}`);
      try {
        await mkdir3(dir);
      } catch (error) {
        if (error.code !== "EEXIST") throw error;
      }
      await checkDirectory();
      file = await open4(temp, "wx");
    }
    const after = saved.after ?? content;
    await file.writeFile(after === content ? bytes : exported(after));
    await file.close();
    await checkDirectory();
    if (stamp3(await info(target)) !== stamp3(before)) throw new Error("\u7F16\u8BD1\u671F\u95F4\u76EE\u6807\u6587\u4EF6\u5DF2\u88AB\u5176\u4ED6\u7A0B\u5E8F\u4FEE\u6539\u3002");
    if (before) {
      await rename3(temp, target);
      renamed = true;
    } else await copyFile2(temp, target, constants.COPYFILE_EXCL);
    return saved;
  } catch (error) {
    if (saved) throw new Error(`PBL \u5DF2\u4FDD\u5B58\uFF0C\u4F46 GBK \u6E90\u7801\u672A\u56DE\u5199\uFF1A${target}\u3002${error.message}`, { cause: error });
    throw error;
  } finally {
    await file?.close().catch(() => {
    });
    if (file && !renamed && await realpath4(dir).then((p) => same(p, dir), () => false)) await unlink(temp).catch(() => {
    });
  }
}

// project-roots.js
import { readFile as readFile4 } from "node:fs/promises";
import { homedir as homedir2 } from "node:os";
import { extname as extname3, isAbsolute as isAbsolute7, join as join9, resolve as resolve6 } from "node:path";
var rootKey = (path) => process.platform === "win32" ? resolve6(path).toLowerCase() : resolve6(path);
var MAX_PROJECTS = 40;
var REGISTRIES = [
  { plugin: "pbnpm-pbd", parts: ["pbnpm-pbd", "projects.json"] },
  { plugin: "pbnpm", parts: ["pbnpm", "projects.json"] }
];
function dshHome() {
  return process.env.DSH_HOME || join9(homedir2(), ".dsh");
}
async function readProjects(ctx, { plugin, parts }, signal, onlyRoot) {
  let raw;
  try {
    raw = await readFile4(join9(dshHome(), ...parts), "utf8");
  } catch {
    return [];
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  const list = Array.isArray(parsed?.projects) ? parsed.projects : [];
  const out = [];
  for (const item of list) {
    signal?.throwIfAborted();
    if (!item || typeof item.root !== "string" || !item.root) continue;
    if (!isAbsolute7(item.root) || typeof item.pbtPath !== "string" || !isAbsolute7(item.pbtPath)) continue;
    if (onlyRoot && rootKey(item.root) !== rootKey(onlyRoot)) continue;
    const extension = extname3(item.pbtPath).toLowerCase();
    if (extension !== ".pbt" && !(plugin === "pbnpm-pbd" && extension === ".exe")) continue;
    const info2 = await stat3(ctx, item.root, signal);
    if (!info2 || info2.type !== "directory") continue;
    out.push({
      id: `${plugin}:${item.pbtPath}`,
      plugin,
      kind: extension === ".exe" ? "exe" : "pbt",
      name: item.pbtPath.split(/[\\/]/u).at(-1) || item.pbtPath,
      root: item.root,
      pbtPath: item.pbtPath,
      pbVersion: Number.isInteger(item.pbVersion) ? item.pbVersion : null,
      libraryNames: (Array.isArray(item.libraries) ? item.libraries : []).map((lib) => lib?.name).filter((name3) => typeof name3 === "string"),
      ...onlyRoot && extension === ".pbt" ? { pblMounts: (Array.isArray(item.libraries) ? item.libraries : []).filter((lib) => typeof lib?.name === "string" && typeof lib.path === "string" && isAbsolute7(lib.path) && /\.pbl$/i.test(lib.path)).map(({ name: name3, path }) => ({ name: name3, path })) } : {},
      ...onlyRoot ? { mounts: (Array.isArray(item.libraries) ? item.libraries : []).filter((l) => typeof l?.name === "string" && /^[^<>:"/\\|?*\x00-\x1f]+\.pb[ld]$/i.test(l.name) && typeof l.path === "string" && isAbsolute7(l.path) && /\.(?:pbl|pbd|exe)$/i.test(l.path)).map(({ name: name3, path }) => ({ name: name3, path })) } : {},
      // Only a host-side exact project lookup gets the original binary paths. Never accept
      // paths or PCode settings from an objects RPC, nor trust a workspace-local marker.
      ...onlyRoot && plugin === "pbnpm-pbd" ? { compiled: (Array.isArray(item.libraries) ? item.libraries : []).filter((lib) => /^[^/\\:]+\.pbd$/i.test(lib?.name) && typeof lib.path === "string" && isAbsolute7(lib.path) && /\.(?:pbd|exe)$/i.test(lib.path)).map((lib) => [lib.name, lib.path]), pcodeVersion: Number.isInteger(item.pcodeVersion) ? item.pcodeVersion : 0 } : {},
      libraries: Array.isArray(item.libraries) ? item.libraries.length : 0
    });
  }
  return out;
}
async function registeredProjects(ctx, signal, onlyRoot, pbdEnabled) {
  const records = Object.getOwnPropertyDescriptor(ctx.fs, /* @__PURE__ */ Symbol.for("@local/dsh-pbnpm/filesystem"))?.value?.records;
  const serves = (p) => records?.get(p.plugin)?.config?.projects?.at?.(p.root);
  const selected = /* @__PURE__ */ new Map();
  for (const registry of REGISTRIES) {
    if (!pbdEnabled && registry.plugin === "pbnpm-pbd") continue;
    for (const project of await readProjects(ctx, registry, signal, onlyRoot)) {
      const key4 = rootKey(project.root), previous = selected.get(key4);
      if (!previous || !serves(previous) && serves(project)) selected.set(key4, project);
    }
  }
  return [...selected.values()];
}
var exec3 = promisify4(execFile3);
async function compiledObjects(project, signal, compiledIndex) {
  if (!project.compiled?.length) return /* @__PURE__ */ new Map();
  if (compiledIndex) {
    const result = /* @__PURE__ */ new Map();
    for (const [library2, path] of project.compiled) result.set(library2, await compiledIndex(path, signal));
    return result;
  }
  try {
    const job = exec3(
      pbPythonRuntime(),
      ["-I", "-B", join9(import.meta.dirname, "pb-object-index.py")],
      { signal, windowsHide: true, timeout: 3e4, maxBuffer: 16 * 1024 * 1024 }
    );
    job.child.stdin.on("error", () => {
    });
    job.child.stdin.end(JSON.stringify({ libraries: project.compiled, pcodeVersion: project.pcodeVersion }));
    return new Map(JSON.parse((await job).stdout));
  } catch {
    signal?.throwIfAborted();
    return /* @__PURE__ */ new Map();
  }
}
async function stat3(ctx, path, signal) {
  try {
    return await ctx.fs.stat(await ctx.fs.resolve(path, { signal }), signal);
  } catch {
    return void 0;
  }
}
function createProjectRoots(ctx, { FsError, writableRoots, compiledIndex, pbdEnabled = true }) {
  const fail = (message, code) => {
    throw new FsError(message, code);
  };
  return {
    async project(root, signal) {
      if (typeof root !== "string" || !isAbsolute7(root)) return null;
      const [project] = await registeredProjects(ctx, signal, root, pbdEnabled);
      return project ?? null;
    },
    async saveSource(request2) {
      const shared = Object.getOwnPropertyDescriptor(ctx.fs, /* @__PURE__ */ Symbol.for("@local/dsh-pbnpm/filesystem"))?.value;
      if (shared && /\.pbl[\\/][^\\/]+$/iu.test(request2.path)) {
        const target = await ctx.fs.resolve(request2.path, { signal: request2.signal });
        for (const record of shared.records.values()) if (record.overlay.isVirtual(target) && record.overlay.mirrorsProjectSource) return request2.write();
      }
      return saveProjectSource(request2, { fs: ctx.fs, project: (root, signal) => this.project(root, signal), writableRoots });
    },
    /** One scan answers everything the explorer needs; nothing here is a file write. */
    async call(operation, payload, signal) {
      if (operation === "objects") {
        const project = await this.project(payload?.root, signal);
        if (!project) fail("\u672A\u627E\u5230\u5F53\u524D PowerBuilder \u5DE5\u7A0B\u3002", "WORLD_ROOTS_PROJECT");
        const libraries = [], skipped = [], compiled = await compiledObjects(project, signal, compiledIndex);
        for (const library2 of new Set(project.libraryNames)) {
          signal?.throwIfAborted();
          if (!/^[^/\\:]+\.(?:pbl|pbd)$/i.test(library2)) continue;
          if (compiled.has(library2)) {
            const pairs = compiled.get(library2);
            libraries.push([library2, payload.binaryNames === true ? pairs : pairs.map(([source]) => source)]);
            continue;
          }
          try {
            const target = await ctx.fs.resolve(join9(project.root, library2), { signal });
            const entries = await ctx.fs.listDir(target, signal);
            libraries.push([library2, entries.filter((e) => e.type === "file" && /^[^/\\:]+\.sr[a-z0-9]+$/i.test(e.name)).map((e) => e.name)]);
          } catch {
            signal?.throwIfAborted();
            skipped.push(library2);
          }
        }
        return { libraries, skipped };
      }
      if (operation !== "scan") fail("\u4E0D\u652F\u6301\u7684\u76EE\u5F55\u63A2\u6D4B\u64CD\u4F5C\u3002", "WORLD_ROOTS_OP");
      const active = signal ?? AbortSignal.timeout(5e3);
      const projects = await registeredProjects(ctx, active, void 0, pbdEnabled);
      projects.sort((left, right) => left.name.localeCompare(right.name));
      const currentProject = typeof payload?.root === "string" && payload.root ? projects.find((p) => rootKey(p.root) === rootKey(payload.root)) : null;
      const repo = await sourceRepository(currentProject, ctx.fs, active).catch(() => {
        active.throwIfAborted();
        return null;
      });
      return { currentProject: repo ? { ...currentProject, sourceGitRoot: repo.root } : currentProject || null, projects: projects.slice(0, MAX_PROJECTS).map(({ libraryNames, ...p }) => p), truncated: projects.length > MAX_PROJECTS };
    }
  };
}

// pbtest.js
import { existsSync as existsSync2 } from "node:fs";
import { stat as stat4 } from "node:fs/promises";
import { delimiter, dirname as dirname8, isAbsolute as isAbsolute8, join as join10 } from "node:path";

// ../vscode-extensions.js
var current = null;
var listeners = /* @__PURE__ */ new Set();
var vscodeExtensions = {
  getSnapshot: () => current,
  subscribe(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  register(extension) {
    if (current) throw new Error("World VSCode \u5DF2\u6CE8\u518C PowerBuilder \u652F\u6301\u3002");
    current = extension;
    for (const notify of listeners) notify();
    return () => {
      if (current !== extension) return;
      current = null;
      for (const notify of listeners) notify();
    };
  }
};

// ../highlight.js
var TYPE_ALIAS = { kw: "kw", ctl: "ctl", fn: "fn", type: "type", str: "str", num: "num", cmt: "cmt", key: "key", tag: "tag", attr: "attr", var: "var", meta: "meta" };
function createBuilder(prefix = []) {
  const lines = [...prefix, []];
  let current2 = lines[lines.length - 1];
  const push = (type, text) => {
    const last = current2[current2.length - 1];
    if (last && last.type === type) {
      last.text += text;
      return;
    }
    current2.push({ type: TYPE_ALIAS[type] ?? "punc", text });
  };
  return {
    lines,
    text(type, value) {
      if (!value) return;
      let start = 0;
      for (let index = 0; index < value.length; index++) {
        if (value.charCodeAt(index) !== 10) continue;
        const head = value.slice(start, index);
        if (head) push(type, head);
        lines.push(current2 = []);
        start = index + 1;
      }
      if (start < value.length) push(type, value.slice(start));
    }
  };
}
var JS_CONTROL = /* @__PURE__ */ new Set([
  "if",
  "else",
  "for",
  "while",
  "do",
  "switch",
  "case",
  "break",
  "continue",
  "return",
  "throw",
  "try",
  "catch",
  "finally",
  "await",
  "yield",
  "async",
  "of",
  "in",
  "instanceof"
]);
var JS_KEYWORD = /* @__PURE__ */ new Set([
  "const",
  "let",
  "var",
  "function",
  "class",
  "extends",
  "new",
  "this",
  "super",
  "import",
  "export",
  "from",
  "as",
  "default",
  "static",
  "get",
  "set",
  "typeof",
  "delete",
  "void",
  "debugger",
  "with",
  "enum",
  "implements",
  "interface",
  "package",
  "private",
  "protected",
  "public",
  "abstract",
  "declare",
  "namespace",
  "readonly",
  "satisfies",
  "keyof",
  "infer"
]);
var JS_CONSTANT = /* @__PURE__ */ new Set(["null", "undefined", "true", "false", "NaN", "Infinity"]);
var PY_CONTROL = /* @__PURE__ */ new Set([
  "if",
  "elif",
  "else",
  "for",
  "while",
  "break",
  "continue",
  "return",
  "try",
  "except",
  "finally",
  "raise",
  "with",
  "as",
  "pass",
  "await",
  "yield",
  "async",
  "lambda",
  "not",
  "and",
  "or",
  "in",
  "is",
  "assert",
  "del",
  "global",
  "nonlocal",
  "match",
  "case"
]);
var PY_KEYWORD = /* @__PURE__ */ new Set(["def", "class", "import", "from", "self", "None", "True", "False"]);
var SH_CONTROL = /* @__PURE__ */ new Set(["if", "then", "elif", "else", "fi", "for", "while", "until", "do", "done", "case", "esac", "return", "break", "continue", "in"]);
var SH_KEYWORD = /* @__PURE__ */ new Set(["function", "export", "local", "readonly", "declare", "source", "set", "unset", "echo", "cd", "eval", "exit", "shift", "trap"]);
var PS_CONTROL = /* @__PURE__ */ new Set(["if", "elseif", "else", "switch", "foreach", "for", "while", "do", "until", "try", "catch", "finally", "return", "break", "continue", "throw", "in"]);
var PS_KEYWORD = /* @__PURE__ */ new Set(["function", "param", "begin", "process", "end", "filter", "class", "enum", "using", "exit"]);
var LUA_CONTROL = /* @__PURE__ */ new Set(["if", "then", "else", "elseif", "end", "for", "while", "do", "repeat", "until", "return", "break", "and", "or", "not", "in"]);
var LUA_KEYWORD = /* @__PURE__ */ new Set(["function", "local", "nil", "true", "false", "self", "require"]);
var SQL_CONTROL = /* @__PURE__ */ new Set([
  "select",
  "from",
  "where",
  "join",
  "left",
  "right",
  "inner",
  "outer",
  "on",
  "group",
  "by",
  "order",
  "having",
  "limit",
  "offset",
  "insert",
  "into",
  "values",
  "update",
  "set",
  "delete",
  "create",
  "alter",
  "drop",
  "table",
  "and",
  "or",
  "not",
  "in",
  "as",
  "union",
  "case",
  "when",
  "then",
  "else",
  "end"
]);
var SQL_KEYWORD = /* @__PURE__ */ new Set(["null", "true", "false", "primary", "key", "foreign", "references", "default", "unique", "index", "view"]);
var CODE_SPECS = {
  javascript: { line: ["//"], block: [["/*", "*/"]], quotes: "'\"`", control: JS_CONTROL, keyword: JS_KEYWORD, constant: JS_CONSTANT },
  typescript: { line: ["//"], block: [["/*", "*/"]], quotes: "'\"`", control: JS_CONTROL, keyword: JS_KEYWORD, constant: JS_CONSTANT },
  clike: { line: ["//"], block: [["/*", "*/"]], quotes: `'"`, control: JS_CONTROL, keyword: JS_KEYWORD, constant: JS_CONSTANT },
  python: { line: ["#"], block: [], quotes: `'"`, triples: ['"""', "'''"], control: PY_CONTROL, keyword: PY_KEYWORD, constant: /* @__PURE__ */ new Set(["None", "True", "False"]), decorator: true },
  ruby: { line: ["#"], block: [], quotes: `'"`, control: /* @__PURE__ */ new Set(["if", "elsif", "else", "end", "unless", "while", "until", "for", "in", "do", "begin", "rescue", "ensure", "return", "yield", "break", "next", "and", "or", "not"]), keyword: /* @__PURE__ */ new Set(["def", "class", "module", "require", "require_relative", "attr_accessor", "nil", "true", "false", "self", "new", "puts"]) },
  lua: { line: ["--"], block: [["--[[", "]]"]], quotes: `'"`, control: LUA_CONTROL, keyword: LUA_KEYWORD },
  sql: { line: ["--"], block: [["/*", "*/"]], quotes: `'"`, control: SQL_CONTROL, keyword: SQL_KEYWORD, insensitive: true },
  shell: { line: ["#"], block: [], quotes: `'"`, control: SH_CONTROL, keyword: SH_KEYWORD, varRe: /(?:^|[^\\])\$(?:\{[^}\n]*\}|[A-Za-z_]\w*|[0-9@*#?$!-])/y, keys: /[ \t]*[A-Za-z_]\w*(?=[ \t]*=)/y },
  batch: { line: ["::", "rem "], block: [], quotes: '"', control: /* @__PURE__ */ new Set(["if", "else", "for", "goto", "call", "exit", "not", "exist", "errorlevel"]), keyword: /* @__PURE__ */ new Set(["echo", "set", "setlocal", "endlocal", "cd", "pushd", "popd", "start", "echo.", "pause", "type", "del", "copy", "move", "mkdir"]), insensitive: true, varRe: /%[^%\n]*%/y },
  powershell: { line: ["#"], block: [["<#", "#>"]], quotes: `'"`, control: PS_CONTROL, keyword: PS_KEYWORD, varRe: /\$(?:\{[^}\n]*\}|[A-Za-z_]\w*)/y },
  yaml: { line: ["#"], block: [], quotes: `'"`, control: /* @__PURE__ */ new Set([]), keyword: /* @__PURE__ */ new Set([]), constant: /* @__PURE__ */ new Set(["true", "false", "null", "yes", "no", "on", "off", "~"]), keys: /[ \t]*(?:-[ \t]+)?(?:"[^"\n]*"|'[^'\n]*'|[^\s:#][^:#\n]*?)(?=[ \t]*:(?:[ \t\n]|$))/y },
  toml: { line: ["#"], block: [], quotes: `'"`, control: /* @__PURE__ */ new Set(["true", "false"]), keyword: /* @__PURE__ */ new Set([]), keys: /[ \t]*[A-Za-z0-9_.-]+(?=[ \t]*=)/y, sections: true },
  ini: { line: [";", "#"], block: [], quotes: `'"`, control: /* @__PURE__ */ new Set(["true", "false", "on", "off", "yes", "no"]), keyword: /* @__PURE__ */ new Set([]), keys: /[ \t]*[A-Za-z0-9_.-]+(?=[ \t]*=)/y, sections: true, insensitive: true }
};
var NUMBER_RE = /(?:0[xX][\da-fA-F_]+|0[bB][01_]+|0[oO][0-7_]+|(?:\d[\d_]*\.?[\d_]*|\.\d[\d_]*)(?:[eE][+-]?\d+)?)(?:[a-zA-Z]{1,3}\b)?/y;
var IDENT_START = /[A-Za-z_$]/u;
var IDENT_PART = /[\w$]/u;
function atLineHead(source, index) {
  for (let cursor = index - 1; cursor >= 0; cursor--) {
    const code = source.charCodeAt(cursor);
    if (code === 10) return true;
    if (code !== 32 && code !== 9 && code !== 13) return false;
  }
  return true;
}
function resumeComment(source, builder, state, marker) {
  if (!state?.blockComment) return 0;
  const close = source.indexOf(marker), end = close < 0 ? source.length : close + marker.length;
  state.blockComment = close < 0;
  builder.text("cmt", source.slice(0, end));
  return end;
}
function quotedEnd(source, cursor, quote, escape, multiline, state) {
  while (cursor < source.length) {
    if (source[cursor] === escape && source[cursor + 1] !== "\n") {
      cursor += 2;
      continue;
    }
    if (source.startsWith(quote, cursor)) {
      if (state) state.quote = "";
      return cursor + quote.length;
    }
    if (source[cursor] === "\n" && !multiline) break;
    cursor++;
  }
  if (state) state.quote = multiline ? quote : "";
  return Math.min(cursor, source.length);
}
function scanCode(source, spec2, resume, lineState) {
  const builder = createBuilder(resume?.lines);
  const length = source.length;
  const { control, keyword, constant } = spec2;
  let index = resume?.offset || resumeComment(source, builder, lineState, spec2.block?.[0]?.[1]);
  if (lineState?.quote) {
    index = quotedEnd(source, 0, lineState.quote, spec2.escape || "\\", true, lineState);
    builder.text("str", source.slice(0, index));
  }
  while (index < length) {
    const code = source.charCodeAt(index);
    if (code === 10) {
      builder.text("punc", "\n");
      index++;
      resume?.checkpoints.push({ offset: index, line: builder.lines.length - 1 });
      continue;
    }
    if (spec2.metadata && (code === 64 || code === 36) && atLineHead(source, index)) {
      spec2.metadata.lastIndex = index;
      const match = spec2.metadata.exec(source);
      if (match) {
        builder.text("meta", match[0]);
        index = spec2.metadata.lastIndex;
        continue;
      }
    }
    if (spec2.sections && code === 91 && atLineHead(source, index)) {
      const end = source.indexOf("]", index);
      if (end > index && !source.slice(index, end).includes("\n")) {
        builder.text("tag", source.slice(index, end + 1));
        index = end + 1;
        continue;
      }
    }
    if (spec2.keys && (index === 0 || source[index - 1] === "\n")) {
      spec2.keys.lastIndex = index;
      const match = spec2.keys.exec(source);
      if (match && match[0].trim()) {
        builder.text("key", match[0]);
        index = spec2.keys.lastIndex;
        continue;
      }
    }
    if (code === 32 || code === 9) {
      let end = index + 1;
      while (end < length && (source[end] === " " || source[end] === "	")) end++;
      builder.text("punc", source.slice(index, end));
      index = end;
      continue;
    }
    if (spec2.line?.length) {
      const marker = spec2.line.find((item) => source.startsWith(item, index) && (item !== "rem " || atLineHead(source, index)));
      if (marker) {
        let end = source.indexOf("\n", index);
        if (end < 0) end = length;
        builder.text("cmt", source.slice(index, end));
        index = end;
        continue;
      }
    }
    if (spec2.block?.length) {
      const pair = spec2.block.find(([open5]) => source.startsWith(open5, index));
      if (pair) {
        const close = source.indexOf(pair[1], index + pair[0].length);
        if (lineState) lineState.blockComment = close < 0;
        const end = close < 0 ? length : close + pair[1].length;
        builder.text("cmt", source.slice(index, end));
        index = end;
        continue;
      }
    }
    if (spec2.quotes.includes(source[index])) {
      const triple = spec2.triples?.find((marker) => source.startsWith(marker, index));
      const quote = triple ?? source[index];
      const multiLine = Boolean(triple) || quote === "`";
      const end = quotedEnd(source, index + quote.length, quote, spec2.escape || "\\", multiLine, lineState);
      builder.text("str", source.slice(index, end));
      index = end;
      continue;
    }
    if (spec2.varRe && (code === 36 || code === 37)) {
      spec2.varRe.lastIndex = index;
      const match = spec2.varRe.exec(source);
      if (match && match[0].length) {
        builder.text("var", match[0]);
        index = spec2.varRe.lastIndex;
        continue;
      }
    }
    if (code >= 48 && code <= 57) {
      NUMBER_RE.lastIndex = index;
      const match = NUMBER_RE.exec(source);
      if (match && match[0].length) {
        builder.text("num", match[0]);
        index = NUMBER_RE.lastIndex;
        continue;
      }
    }
    const char = source[index];
    if (spec2.decorator && code === 64 && IDENT_START.test(source[index + 1] ?? "")) {
      let cursor = index + 1;
      while (cursor < length && IDENT_PART.test(source[cursor])) cursor++;
      builder.text("fn", source.slice(index, cursor));
      index = cursor;
      continue;
    }
    if (IDENT_START.test(char)) {
      let cursor = index + 1;
      while (cursor < length && IDENT_PART.test(source[cursor])) cursor++;
      const word = source.slice(index, cursor);
      const folded = spec2.insensitive ? word.toLowerCase() : word;
      let probe = cursor;
      while (probe < length && source[probe] === " ") probe++;
      let type = "punc";
      if (spec2.enums && source[cursor] === "!") {
        builder.text("num", source.slice(index, cursor + 1));
        index = cursor + 1;
        continue;
      }
      if (constant?.has(folded)) type = "num";
      else if (control?.has(folded)) type = "ctl";
      else if (keyword?.has(folded)) type = "kw";
      else if (spec2.types?.has(folded)) type = "type";
      else if (source[probe] === "(" && (!spec2.insensitive || spec2.functions)) type = "fn";
      else if (/^[A-Z][a-z]/u.test(word)) type = "type";
      else if (/^[A-Z][A-Z0-9_]{2,}$/u.test(word)) type = "var";
      builder.text(type, word);
      index = cursor;
      continue;
    }
    builder.text("punc", char);
    index++;
  }
  return builder.lines;
}
function markdownRegion(line, state, fences2 = vscodeExtensions.getSnapshot()?.language.fences) {
  if (line.indexOf("`") < 0 && line.indexOf("~") < 0) return state.fence ? state.pbFence ? "pb" : "other" : "prose";
  const match = /^ {0,3}(`{3,}|~{3,})(.*)$/u.exec(line.replace(/\r$/u, ""));
  if (state.fence) {
    if (!match || match[1][0] !== state.fence[0] || match[1].length < state.fence.length || match[2].trim())
      return state.pbFence ? "pb" : "other";
    state.fence = "";
    state.fenceLang = "";
    state.pbFence = false;
    return "close";
  }
  if (!match || match[1][0] === "`" && match[2].includes("`")) return "prose";
  state.fence = match[1];
  state.fenceLang = match[2].trim().split(/[\s:;,?{]/u, 1)[0].toLowerCase();
  state.pbFence = !!fences2?.has(state.fenceLang);
  state.blockComment = false;
  state.quote = "";
  state.native = "";
  return "open";
}

// powerscript.js
var PB_CONTROL = new Set("if then else elseif end for to step next do loop while until choose case return exit continue try catch finally throw halt goto on event call trigger select from where into using connect disconnect commit rollback fetch declare cursor open close execute prepare describe".split(" "));
var PB_KEYWORD = new Set("global local shared public private protected type within forward prototypes variables function subroutine library alias system rpc ref readonly autoinstantiate and or not mod create destroy this super parent ancestor throws dynamic sqlsa sqlca true false null".split(" "));
var PB_TYPES = new Set("any blob boolean byte char character date datetime decimal dec double integer int long longlong longptr real string time uint unsignedinteger ulong unsignedlong window userobject application transaction datawindow datastore commandbutton statictext singlelineedit multilineedit".split(" "));
var spec = {
  line: ["//"],
  block: [["/*", "*/"]],
  quotes: `'"`,
  control: PB_CONTROL,
  keyword: PB_KEYWORD,
  types: PB_TYPES,
  insensitive: true,
  escape: "~",
  enums: true,
  functions: true,
  metadata: /(?:@[^\n]*|\$PBExport(?:Header|Comments)\$[^\n]*)/iy
};
function powerScriptLineTokens(line, state) {
  return scanCode(line, spec, void 0, state)[0];
}
function powerScriptPass(previous) {
  const rows = [/* @__PURE__ */ new Map(), /* @__PURE__ */ new Map()];
  function scan(line, state) {
    const mode = state.blockComment ? 1 : 0, map = rows[mode];
    let entry = map.get(line) || previous?.[mode].get(line);
    if (!entry) {
      const own = (" " + line).slice(1);
      const tokens = powerScriptLineTokens(own, state);
      entry = { text: own, tokens, blockComment: Boolean(state.blockComment) };
    }
    map.set(entry.text, entry);
    state.blockComment = entry.blockComment;
    return entry.tokens;
  }
  return { rows, scan };
}
var embeddedCpp = {
  ...CODE_SPECS.clike,
  keyword: new Set("alignas auto const constexpr extern inline namespace new nullptr operator private public sizeof static struct template typedef typename union using virtual volatile".split(" ")),
  types: new Set("bool char double float int int32_t int64_t long short signed uint32_t uint64_t unsigned void".split(" "))
};
function embeddedLine(line, state) {
  if (!state.blockComment && !state.quote) {
    if (!state.native) {
      const begin = /^\s*@(c|cpb|cs|cspb|rust|rustpb|go|gopb|pypb)(?:\s|$)/iu.exec(line);
      if (begin) {
        state.native = begin[1].toLowerCase();
        return [{ type: "meta", text: line }];
      }
    } else if (/^\s*@end\s+(\w+)\s*$/iu.exec(line)?.[1].toLowerCase() === state.native) {
      state.native = "";
      return [{ type: "meta", text: line }];
    }
  }
  const activeSpec = !state.native ? spec : state.native === "pypb" ? CODE_SPECS.python : embeddedCpp;
  return scanCode(line, activeSpec, void 0, state)[0];
}
var testLead = /^(?:@|(?:end|forward|type|public|private|protected|global|local|subroutine|function)\b)/i;
function markdownTestEvent(line, state) {
  const region = markdownRegion(line, state, fences);
  if (region === "open" && state.pbFence) return true;
  if (region !== "pb") return null;
  if (!state.native && !state.quote && !state.blockComment && !line.includes("/*") && !testLead.test(line.trimStart())) return null;
  const tokens = embeddedLine(line, state);
  if (state.native) return null;
  const code = tokens.map((t) => t.type === "cmt" ? " " : t.text).join("").trim();
  return testLead.test(code) ? code : null;
}
function markdownTestCollector() {
  const blocks = [];
  let block, routine, section = "";
  function accept(code, n) {
    if (code === true) {
      block = { index: blocks.length + 1, line: n, cases: [] };
      blocks.push(block);
      routine = null;
      section = "";
      return;
    }
    if (section) {
      if (section.test(code)) section = "";
      return;
    }
    if (/^(?:forward|type)\s+prototypes$/i.test(code)) {
      section = /^end\s+prototypes$/i;
      return;
    }
    if (/^@[\w]+\.sr\w\..*;$/i.test(code)) {
      section = /^@(?:[\w]+\.sr\w\.)?end\s/i;
      return;
    }
    const signature = /^(?:(?:public|private|protected|global|local)\s+)?(subroutine|function)\s+(?:\w+\s+)?(\w+)\s*\([^)]*\)\s*;?$/i.exec(code);
    if (signature) routine = { kind: signature[1].toLowerCase(), name: signature[2], line: n };
    else if (routine && /^end\s+(subroutine|function)\s*;?$/i.exec(code)?.[1].toLowerCase() === routine.kind) {
      if (/^test_/i.test(routine.name)) block.cases.push({ name: routine.name, line: routine.line });
      routine = null;
    }
  }
  function finish() {
    for (const { cases } of blocks) {
      const names = cases.map((c) => c.name.toLowerCase()).sort();
      const ambiguous = new Set(names.filter((name3, i) => names[i + 1]?.startsWith(name3)));
      for (const c of cases) if (ambiguous.has(c.name.toLowerCase())) c.ambiguous = true;
    }
    return blocks;
  }
  return { accept, finish };
}
function markdownTestBlocks(source) {
  const state = {}, collector = markdownTestCollector();
  let n = 0;
  for (const line of source.split("\n")) {
    n++;
    const event = markdownTestEvent(line, state);
    if (event !== null) collector.accept(event, n);
  }
  return collector.finish();
}
var fences = /* @__PURE__ */ new Set(["pbtest", "powerscript", "powerbuilder"]);
var language = {
  spec,
  fences,
  embeddedLine,
  powerScriptPass,
  powerScriptLineTokens,
  extensions: new Set("sra sru srw srd srm srf srs srq srp pb pbtest powerscript".split(" "))
};

// pbtest.js
async function runPbTest({ payload, active, openDocument, runner, fail, toolDirs, wrapper, maxOutput }) {
  if (process.platform !== "win32") fail("PBTest \u9700\u8981 Windows \u4E0A\u7684 pbnpm\u3002");
  if (!/\.(md|markdown)$/iu.test(payload.path) || !openDocument) fail("\u8BF7\u9009\u62E9\u5DF2\u6253\u5F00\u7684 Markdown \u6587\u6863\u3002");
  const doc = await openDocument(payload, active);
  if (doc.version !== payload.version || !doc.version) fail("\u78C1\u76D8\u6587\u4EF6\u5DF2\u53D8\u66F4\uFF0C\u8BF7\u91CD\u65B0\u6253\u5F00\u540E\u8FD0\u884C\u3002");
  if (doc.encoding !== "UTF-8" || !isAbsolute8(doc.path) || !/\.(md|markdown)$/iu.test(doc.path) || !(await stat4(doc.path).catch(() => null))?.isFile()) fail("\u53EA\u80FD\u8FD0\u884C\u672C\u673A\u78C1\u76D8\u4E0A\u7684 UTF-8 Markdown\u3002");
  const blocks = markdownTestBlocks(doc.source);
  if (!blocks.length) fail("\u6587\u6863\u5185\u6CA1\u6709 PBTest \u4EE3\u7801\u5757\u3002");
  const args = ["test", doc.path, "--engine", "c", "--ensure-runtime", "-v"];
  if (payload.blockIndex !== void 0 || payload.caseName !== void 0) {
    const block = blocks.find((b) => b.index === payload.blockIndex);
    if (!block) fail("\u6240\u9009 PBTest \u4EE3\u7801\u5757\u4E0D\u5B58\u5728\u3002");
    args.push("--markdown-block", `${doc.path}::markdown:${block.index}`);
    if (payload.caseName !== void 0) {
      const item = block.cases.find((c) => c.name === payload.caseName);
      if (!item || item.ambiguous) fail("\u6240\u9009\u7528\u4F8B\u4E0D\u5B58\u5728\uFF0C\u6216\u540D\u79F0\u65E0\u6CD5\u552F\u4E00\u7B5B\u9009\u3002");
      args.push("--filter", `::${item.name}`);
    }
  }
  const dirs = [...toolDirs(), ...(process.env.PATH || "").split(delimiter)];
  const exe = dirs.filter((dir) => isAbsolute8(dir)).map((dir) => join10(dir, "pbnpm.exe")).find((path) => existsSync2(path));
  if (!exe) fail("\u627E\u4E0D\u5230 pbnpm.exe\uFF0C\u8BF7\u5B89\u88C5 pbnpm \u63D2\u4EF6\u6216\u5C06\u5176\u52A0\u5165 PATH\u3002");
  runner.prune();
  if (runner.full()) fail("\u5DF2\u6709\u592A\u591A\u547D\u4EE4\u5728\u8FD0\u884C\uFF0C\u8BF7\u7A0D\u540E\u91CD\u8BD5\u3002", "WORLD_TERMINAL_BUSY");
  return runner.start({
    argv: [process.execPath, wrapper, exe, ...args],
    cwd: dirname8(doc.path),
    signal: active,
    env: { ELECTRON_RUN_AS_NODE: "1", WORLD_PBNPM_MERGE: "1" },
    stdio: { stdin: "ignore", stdout: { maxBytes: maxOutput }, stderr: { maxBytes: 4096 } }
  });
}

// host-src.js
var name2 = "world-vscode-pb";
var inject = ["worldVscodeHost", "fs", "sessions", "sandboxPolicy", "connection"];
function apply(ctx) {
  const { serve, editor, toolDirs, FsError, writableRoots, compiledIndex, pbdEnabled } = ctx.worldVscodeHost;
  serve(ctx, "world-vscode-pb-api", ["catalog"], runtimeApiService(), "WORLD_PB_SYSTEM_API");
  const roots = createProjectRoots(ctx, { FsError, writableRoots, compiledIndex, pbdEnabled });
  serve(ctx, "world-vscode-roots", ["objects"], roots, "WORLD_VSCODE_ROOTS");
  serve(ctx, "world-vscode-roots", ["other-files"], createOtherFiles({ roots, sessionOf: editor.sessionOf }), "WORLD_PB_OTHER_FILES");
  const baselines = createPbBaselines(ctx, { roots, sessionOf: editor.sessionOf, compiledIndex, withProjectLock: ctx.worldVscodeHost.withProjectBaselineLock });
  serve(ctx, "world-vscode-pb-baseline", ["open", "forget", "status", "source", "diff", "commit", "undo"], baselines, "WORLD_PB_BASELINE");
  ctx.effect(() => () => baselines.dispose(), "world-vscode-pb: temporary baselines");
  const packages = createPackageService(ctx, { roots, sessionOf: editor.sessionOf, toolDirs, writableRoots });
  ctx.effect(() => ctx.provide("worldVscodeProjects", { ...roots, saveSource: (request2) => packages.saveSource(request2), runTests: runPbTest }), "world-vscode-pb: project roots");
  serve(ctx, "world-pb-packages", ["list", "install", "uninstall", "draft-info", "draft-create", "draft-add", "draft-install"], packages, "WORLD_PB_PACKAGES");
  ctx.effect(() => () => packages.dispose(), "world-vscode-pb: packages");
  const actions = createPbActions(ctx, { roots, sessionOf: editor.sessionOf, writableRoots, toolDirs });
  serve(ctx, "world-vscode-pb", ["run", "build", "build-pbd", "import-source", "status", "stop"], actions, "WORLD_VSCODE_PB");
  ctx.effect(() => () => actions.dispose(), "world-vscode-pb: project jobs");
  ctx.inject(["webServer"], (scope) => {
    if (typeof scope.webServer.registerUpgrade !== "function") return;
    const relay = createNoVncRelay(process.env.WORLD_PB_NOVNC_URL, scope.connection);
    scope.effect(() => scope.webServer.registerUpgrade(relay), "world: authenticated noVNC relay");
    scope.effect(() => () => relay.dispose(), "world: noVNC relay connections");
  });
  ctx.inject(["worldVscodeTerminal"], (scope) => {
    serve(scope, "world-terminal", ["pbtest"], scope.worldVscodeTerminal, "WORLD_PBTEST");
  });
}
export {
  apply,
  inject,
  name2 as name
};
