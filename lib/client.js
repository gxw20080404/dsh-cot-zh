window.__ModuleLoader__.load({
  id: "dsh-cot-zh",
  factory: (require) => {
    var module = { exports: {} };
    var exports = module.exports;
    Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });

    var React = require("react");
    var h = React.createElement;

    // 流式尾段的重译间隔：生成过程中大约每 0.9s 把当前尚未结束的一段送去翻译一次。
    var TAIL_INTERVAL_MS = 900;
    // 太短的尾段（如单个字符、换行）不值得发请求。
    var TAIL_MIN_CHARS = 2;

    /**
     * 把思考内容切成“已完成片段”和“仍在增长的尾段”。
     * 空白与 Markdown 原文保持原样；超过 maxChars 的长段再按空白/长度切开。
     * 与官方思考链翻译组件的切分规则保持一致，避免切换时排版跳动。
     */
    function splitReasoning(text, running, maxChars) {
      var result = [];
      var separator = /\r?\n(?:[\t ]*\r?\n)+/g;
      var start = 0;
      var limit = Math.max(64, maxChars || 4000);
      while (true) {
        var match = separator.exec(text);
        var remaining = text.slice(start, match ? match.index : text.length);
        while (remaining.length > limit) {
          var cut = limit;
          if (/[\uD800-\uDBFF]/.test(remaining.charAt(cut - 1))) cut -= 1;
          var whitespace = remaining.slice(0, cut).search(/\s+\S*$/);
          if (whitespace > 0) cut = whitespace;
          var source = remaining.slice(0, cut);
          remaining = remaining.slice(cut);
          var suffix = (remaining.match(/^\s+/) || [""])[0];
          remaining = remaining.slice(suffix.length);
          result.push({ text: source, suffix: suffix, complete: true });
        }
        result.push({
          text: remaining,
          suffix: match ? match[0] : "",
          complete: match !== null || !running,
        });
        if (match === null) return result;
        start = match.index + match[0].length;
      }
    }

    function hasOwn(object, key) {
      return Object.prototype.hasOwnProperty.call(object, key);
    }

    var styles = {
      toolbar: {
        display: "flex",
        alignItems: "center",
        flexWrap: "wrap",
        gap: "6px",
        minHeight: "24px",
        marginBottom: "4px",
      },
      button: {
        background: "transparent",
        border: "none",
        padding: "2px 4px",
        marginInlineStart: "-4px",
        color: "var(--dsw-alias-label-tertiary, #8a8a8a)",
        cursor: "pointer",
        font: "inherit",
        fontSize: "12px",
        lineHeight: "20px",
      },
      status: {
        color: "var(--dsw-alias-label-tertiary, #8a8a8a)",
        fontSize: "12px",
        lineHeight: "20px",
      },
      error: {
        color: "var(--dsw-alias-label-primary, #333)",
        fontSize: "12px",
        lineHeight: "20px",
      },
    };

    /**
     * 思考链正文的实时翻译视图：
     * - 已完成段落立即翻译，译文随流式输出逐段补齐；
     * - 正在生成的尾段按间隔重译，译晚一步也不把已译内容退回去；
     * - 默认显示译文，工具栏提供“显示原文 / 显示译文”切换。
     */
    function LiveReasoningBody(props) {
      var text = props.text || "";
      var running = !!props.running;
      var translate = props.translate;
      var limits = props.limits;
      var renderFactorySlot = props.renderFactorySlot;

      var prefsState = React.useState(null);
      var prefs = prefsState[0];
      var setPrefs = prefsState[1];
      var cacheState = React.useState({});
      var cache = cacheState[0];
      var setCache = cacheState[1];
      var tailState = React.useState(null);
      var tailLatest = tailState[0];
      var setTailLatest = tailState[1];
      var originalState = React.useState(false);
      var showOriginal = originalState[0];
      var setShowOriginal = originalState[1];
      var failedState = React.useState(false);
      var failed = failedState[0];
      var setFailed = failedState[1];
      var pendingState = React.useState(0);
      var pending = pendingState[0];
      var setPending = pendingState[1];
      var tickState = React.useState(0);
      var tick = tickState[0];
      var setTick = tickState[1];
      var retryState = React.useState(0);
      var retryNonce = retryState[0];
      var setRetryNonce = retryState[1];

      var aliveRef = React.useRef(true);
      var signalRef = React.useRef(null);
      var cacheRef = React.useRef({});
      var prefsRef = React.useRef(null);
      var translateRef = React.useRef(translate);
      var limitsRef = React.useRef(limits);
      var inFlightRef = React.useRef(new Set());
      var liveInFlightRef = React.useRef(false);
      var failedSourcesRef = React.useRef(new Set());
      var lastTailAtRef = React.useRef(0);
      translateRef.current = translate;
      limitsRef.current = limits;

      if (signalRef.current === null) signalRef.current = new AbortController();

      // 组件卸载时取消自己的翻译请求，避免把结果写回已经消失的视图。
      React.useEffect(() => {
        aliveRef.current = true;
        if (signalRef.current === null || signalRef.current.signal.aborted) {
          signalRef.current = new AbortController();
        }
        return () => {
          aliveRef.current = false;
          if (signalRef.current) signalRef.current.abort();
        };
      }, []);

      // 读取宿主当前接受的翻译服务、目标语言和单次请求长度上限。
      React.useEffect(() => {
        var controller = signalRef.current;
        var cancelled = false;
        var lim = limitsRef.current;
        if (typeof lim !== "function") {
          setFailed(true);
          return undefined;
        }
        Promise.resolve()
          .then(function () {
            return lim(controller.signal);
          })
          .then(function (value) {
            if (cancelled || !aliveRef.current) return;
            var language =
              value.preferences.targetLanguage === "auto"
                ? "zh"
                : value.preferences.targetLanguage;
            var next = {
              provider: value.preferences.provider,
              targetLanguage: language,
              maxTextChars: value.maxTextChars,
            };
            prefsRef.current = next;
            setPrefs(next);
          })
          .catch(function () {
            if (!cancelled && aliveRef.current && !controller.signal.aborted) {
              setFailed(true);
            }
          });
        return () => {
          cancelled = true;
        };
      }, [retryNonce]);

      // 思考仍在流式输出时，每秒戳一下翻译调度器，让尾段即使长时间不停顿也能被重译。
      React.useEffect(() => {
        if (!running) return undefined;
        var id = setInterval(function () {
          setTick(function (value) {
            return value + 1;
          });
        }, 1000);
        return function () {
          clearInterval(id);
        };
      }, [running]);

      // 翻译调度：已完成的片段立即送入；未完成的尾段按节流间隔送入。
      React.useEffect(() => {
        if (!prefs || failed) return;
        var signal = signalRef.current.signal;
        if (typeof translateRef.current !== "function") return;

        var parts = splitReasoning(text, running, prefs.maxTextChars);
        var tail = parts.length > 0 ? parts[parts.length - 1] : null;

        var start = function (source, live) {
          if (hasOwn(cacheRef.current, source)) return;
          if (inFlightRef.current.has(source)) return;
          if (failedSourcesRef.current.has(source)) return;
          if (live) {
            if (liveInFlightRef.current) return;
            liveInFlightRef.current = true;
          }
          inFlightRef.current.add(source);
          setPending(function (value) {
            return value + 1;
          });
          var provider = prefsRef.current.provider;
          // 流式尾段的快照会不断变化，逐次持久化会让 Session 日志膨胀且没有复用价值；
          // 匿名的 Bing/Google 路由直接走无状态请求，只有完成的片段才写入宿主缓存。
          var stateless =
            live === true && (provider === "bing" || provider === "google");
          Promise.resolve()
            .then(function () {
              return translateRef.current(
                {
                  provider: provider,
                  targetLanguage: prefsRef.current.targetLanguage,
                  text: source,
                },
                signal,
                stateless
              );
            })
            .then(function (translated) {
              if (!aliveRef.current) return;
              if (typeof translated !== "string") return;
              if (live) {
                // 尾段快照只保留最新一份，避免长任务里不断增长的临时文本
                // 一直占据内存；完成后的最终文本会走普通的片段翻译并进缓存。
                setTailLatest({ source: source, translated: translated });
              } else {
                cacheRef.current[source] = translated;
                setCache(Object.assign({}, cacheRef.current));
              }
            })
            .catch(function () {
              if (!aliveRef.current || signal.aborted) return;
              failedSourcesRef.current.add(source);
              setFailed(true);
            })
            .finally(function () {
              inFlightRef.current.delete(source);
              if (live) liveInFlightRef.current = false;
              if (aliveRef.current) {
                setPending(function (value) {
                  return Math.max(0, value - 1);
                });
              }
            });
        };

        for (var i = 0; i < parts.length; i += 1) {
          var part = parts[i];
          if (part.complete && part.text.trim() !== "") {
            start(part.text, false);
          }
        }

        if (
          running &&
          tail &&
          !tail.complete &&
          tail.text.trim().length >= TAIL_MIN_CHARS
        ) {
          var now = Date.now();
          if (
            !hasOwn(cacheRef.current, tail.text) &&
            !inFlightRef.current.has(tail.text) &&
            !failedSourcesRef.current.has(tail.text) &&
            !liveInFlightRef.current &&
            now - lastTailAtRef.current >= TAIL_INTERVAL_MS
          ) {
            lastTailAtRef.current = now;
            start(tail.text, true);
          }
        }
      }, [text, running, prefs, tick, retryNonce, failed]);

      // 拼出要显示的文本：优先用精确译文，没有时回退到最近一次尾段译文（它对应的
      // 原文仍是当前片段的前缀），再没有就显示原文。切换原文时直接显示源文本。
      var parts =
        prefs !== null
          ? splitReasoning(text, running, prefs.maxTextChars)
          : [{ text: text, suffix: "", complete: !running }];
      var display = text;
      if (!showOriginal) {
        var out = "";
        for (var j = 0; j < parts.length; j += 1) {
          var current = parts[j];
          var translated = cache[current.text];
          if (
            translated === undefined &&
            tailLatest !== null &&
            current.text.indexOf(tailLatest.source) === 0
          ) {
            translated = tailLatest.translated;
          }
          out += (translated !== undefined ? translated : current.text) + current.suffix;
        }
        display = out;
      }

      var retry = function () {
        failedSourcesRef.current.clear();
        lastTailAtRef.current = 0;
        setFailed(false);
        setRetryNonce(function (value) {
          return value + 1;
        });
      };

      return h(
        "div",
        { "data-cot-live-zh": "true" },
        h(
          "div",
          { style: styles.toolbar },
          h(
            "button",
            {
              type: "button",
              style: styles.button,
              disabled: failed,
              onClick: function () {
                setShowOriginal(function (value) {
                  return !value;
                });
              },
            },
            showOriginal ? "显示译文" : "显示原文"
          ),
          pending > 0 && !failed
            ? h("span", { style: styles.status }, "实时翻译中…")
            : null,
          failed
            ? h(
                "span",
                { style: styles.error },
                "翻译失败，未译部分显示原文"
              )
            : null,
          failed
            ? h(
                "button",
                {
                  type: "button",
                  style: styles.button,
                  onClick: retry,
                },
                "重试"
              )
            : null
        ),
        renderFactorySlot("conversation.chat.reasoning.content", {
          text: display,
          running: running,
        })
      );
    }

    /**
     * 折叠状态下的思考链预览不在任何插槽里（Chat 自己用 firstLine/latestParagraph 渲染），
     * 因此这里用 DOM 层兜底：找到预览文字节点，把它替换成译文，并在悬停时用 title 保留原文。
     * 只在文本仍与翻译请求的快照一致时才写回，不会和 React 的流式更新打架。
     */
    function setupPreviewTranslation(child) {
      if (
        typeof document === "undefined" ||
        typeof MutationObserver === "undefined"
      ) {
        return;
      }

      var controller = new AbortController();
      var prefs = null;
      var unsupported = false;
      var maxActive = 2;
      var active = 0;
      var queue = [];
      var unitCache = new Map();
      var unitInflight = new Map();
      var failedUntil = new Map();
      var states = new WeakMap();
      var appliedStates = new Set();
      var busy = new WeakSet();
      var MAX_UNITS = 400;
      var SCAN_DELAY_MS = 100;
      var FAIL_COOLDOWN_MS = 30000;

      function remember(map, key, value) {
        map.set(key, value);
        if (map.size > MAX_UNITS) {
          var first = map.keys().next();
          if (!first.done && first.value !== key) map.delete(first.value);
        }
        return value;
      }

      // 取元素里最长的非空文本节点：TextShimmer 的可见副本是唯一带文字的节点，
      // 高亮装饰副本只有 data-shimmer-text 属性，没有文本。
      function findTextNode(root) {
        var walker = document.createTreeWalker(root, 4, null);
        var best = null;
        var node = walker.nextNode();
        while (node !== null) {
          var value = node.nodeValue || "";
          if (
            value.trim() !== "" &&
            (best === null || value.length > best.nodeValue.length)
          ) {
            best = node;
          }
          node = walker.nextNode();
        }
        return best;
      }

      function pump() {
        while (active < maxActive && queue.length > 0) {
          (function (job) {
            active += 1;
            Promise.resolve()
              .then(job.task)
              .then(job.resolve, job.reject)
              .then(function () {
                active -= 1;
                pump();
              });
          })(queue.shift());
        }
      }

      function enqueue(task) {
        return new Promise(function (resolve, reject) {
          queue.push({ task: task, resolve: resolve, reject: reject });
          pump();
        });
      }

      function translateUnit(source) {
        if (unitCache.has(source)) {
          return Promise.resolve(unitCache.get(source));
        }
        if (unitInflight.has(source)) {
          return unitInflight.get(source);
        }
        var task = enqueue(function () {
          return Promise.resolve(
            child.remote.cotTranslation.translate(
              {
                provider: prefs.provider,
                targetLanguage: prefs.targetLanguage,
                text: source,
              },
              controller.signal
            )
          ).then(function (result) {
            if (!result.ok) throw result.error;
            return result.value;
          });
        }).then(
          function (translated) {
            remember(unitCache, source, translated);
            failedUntil.delete(source);
            return translated;
          },
          function (error) {
            failedUntil.set(source, Date.now());
            throw error;
          }
        );
        var settled = task.finally(function () {
          unitInflight.delete(source);
        });
        unitInflight.set(source, settled);
        return settled;
      }

      // 长文本按同一套段落/长度规则切块翻译后拼回去。
      function translateDetail(source) {
        var parts = splitReasoning(source, false, prefs.maxTextChars);
        var output = "";
        var chain = Promise.resolve();
        parts.forEach(function (part) {
          chain = chain.then(function () {
            if (part.text.trim() === "") {
              output += part.text + part.suffix;
              return undefined;
            }
            var failedAt = failedUntil.get(part.text);
            if (failedAt !== undefined && Date.now() - failedAt < FAIL_COOLDOWN_MS) {
              throw new Error("translation cooldown");
            }
            return translateUnit(part.text).then(function (translated) {
              output += translated + part.suffix;
            });
          });
        });
        return chain.then(function () {
          return output;
        });
      }

      function tryCached(source) {
        var parts = splitReasoning(source, false, prefs.maxTextChars);
        var output = "";
        for (var i = 0; i < parts.length; i += 1) {
          var part = parts[i];
          if (part.text.trim() === "") {
            output += part.text + part.suffix;
          } else if (unitCache.has(part.text)) {
            output += unitCache.get(part.text) + part.suffix;
          } else {
            return null;
          }
        }
        return output;
      }

      function applyValue(element, node, expected, applied, tooltip) {
        if (!node.isConnected) return false;
        if ((node.nodeValue || "") !== expected) return false;
        var previous = states.get(element);
        if (previous !== undefined) appliedStates.delete(previous);
        var state = { element: element, node: node, applied: applied, source: expected };
        states.set(element, state);
        appliedStates.add(state);
        if ((node.nodeValue || "") !== applied) node.nodeValue = applied;
        try {
          element.title = tooltip;
        } catch (_error) {
          // 有些节点不允许设置 title，忽略即可。
        }
        return true;
      }

      function requestApply(element, node, expected, detail, prefix) {
        var cached = tryCached(detail);
        if (cached !== null) {
          applyValue(element, node, expected, prefix + cached, expected);
          return;
        }
        // 同一个元素一次只保留一个在途请求；流式文字继续增长时，等当前请求
        // 结束后再对最新文本发下一次，避免为每个增量各开一个并发请求。
        if (busy.has(element)) return;
        busy.add(element);
        translateDetail(detail).then(
          function (translated) {
            busy.delete(element);
            if (!element.isConnected) return;
            var latest = findTextNode(element);
            if (latest === null) return;
            if (!applyValue(element, latest, expected, prefix + translated, expected)) {
              scheduleScan();
            }
          },
          function () {
            busy.delete(element);
            // 拿不到译文就保持原文；扫描时如果冷却已过会自然重试。
          }
        );
      }

      function scanRowPreviews() {
        var elements = document.querySelectorAll(
          '[data-variant="think"][data-preview] [class*="summaryText"]'
        );
        for (var i = 0; i < elements.length; i += 1) {
          var element = elements[i];
          var node = findTextNode(element);
          if (node === null) continue;
          var current = node.nodeValue || "";
          if (current.trim() === "") continue;
          var state = states.get(element);
          if (state !== undefined && state.node === node && current === state.applied) {
            continue;
          }
          requestApply(element, node, current, current, "");
        }
      }

      // 工具行（Bash/Pwsh → 标题「运行命令」）的摘要同样是 Collapsed 预览。
      // 仅处理 data-variant="bash" 的命令行，避免把读/写/搜索工具里的文件路径、
      // 搜索式等参数也翻掉。
      function findToolSummary(root) {
        var candidates = root.querySelectorAll('[class*="summary"]');
        for (var i = 0; i < candidates.length; i += 1) {
          var classes = (candidates[i].getAttribute("class") || "").split(/\s+/);
          for (var j = 0; j < classes.length; j += 1) {
            if (/(^|_)summary$/.test(classes[j])) return candidates[i];
          }
        }
        return null;
      }

      function scanToolRows() {
        var roots = document.querySelectorAll('[data-variant="bash"][data-tool]');
        for (var i = 0; i < roots.length; i += 1) {
          var summary = findToolSummary(roots[i]);
          if (summary === null) continue;
          var node = findTextNode(summary);
          if (node === null) continue;
          var current = node.nodeValue || "";
          if (current.trim() === "") continue;
          var state = states.get(summary);
          if (state !== undefined && state.node === node && current === state.applied) {
            continue;
          }
          requestApply(summary, node, current, current, "");
        }
      }

      function scanGroupHeaders() {
        var buttons = document.querySelectorAll(
          'button[data-process-activity="thinking"], button[data-process-activity="commands"]'
        );
        for (var i = 0; i < buttons.length; i += 1) {
          var button = buttons[i];
          var node = findTextNode(button);
          if (node === null) continue;
          var current = node.nodeValue || "";
          if (current.trim() === "") continue;
          var state = states.get(button);
          if (state !== undefined && state.node === node && current === state.applied) {
            continue;
          }
          var separator = current.indexOf(" · ");
          if (separator === -1) continue;
          var prefix = current.slice(0, separator + 3);
          var detail = current.slice(separator + 3);
          if (detail.trim() === "") continue;
          requestApply(button, node, current, detail, prefix);
        }
      }

      function scan() {
        if (prefs === null || controller.signal.aborted) return;
        scanRowPreviews();
        scanToolRows();
        scanGroupHeaders();
      }

      var scanTimer = null;
      function scheduleScan() {
        if (scanTimer !== null || controller.signal.aborted) return;
        scanTimer = window.setTimeout(function () {
          scanTimer = null;
          scan();
        }, SCAN_DELAY_MS);
      }

      function loadPrefs() {
        if (unsupported || controller.signal.aborted) return;
        Promise.resolve(child.remote.cotTranslation.limits(controller.signal))
          .then(function (result) {
            if (!result.ok) throw result.error;
            var preferences = result.value.preferences;
            // 预览使用无状态请求（不写会话日志），只支持匿名的 Bing/Google 路由。
            if (
              preferences.provider !== "bing" &&
              preferences.provider !== "google"
            ) {
              unsupported = true;
              return;
            }
            prefs = {
              provider: preferences.provider,
              targetLanguage:
                preferences.targetLanguage === "auto"
                  ? "zh"
                  : preferences.targetLanguage,
              maxTextChars: result.value.maxTextChars,
            };
            scheduleScan();
          })
          .catch(function () {
            if (controller.signal.aborted) return;
            window.setTimeout(function () {
              if (!controller.signal.aborted && prefs === null) loadPrefs();
            }, 3000);
          });
      }

      var observer = new MutationObserver(scheduleScan);
      observer.observe(document.documentElement, {
        childList: true,
        subtree: true,
        characterData: true,
      });

      if (typeof child.effect === "function") {
        child.effect(function () {
          return function () {
            observer.disconnect();
            if (scanTimer !== null) window.clearTimeout(scanTimer);
            controller.abort();
            // 插件被关闭或热重载时把预览恢复成原文，避免留下无主译文。
            appliedStates.forEach(function (state) {
              try {
                if (
                  state.node.isConnected &&
                  (state.node.nodeValue || "") === state.applied
                ) {
                  state.node.nodeValue = state.source;
                }
                if (
                  state.element.title === state.source ||
                  state.element.title === state.applied
                ) {
                  state.element.removeAttribute("title");
                }
              } catch (_error) {
                // 节点已属于其他视图，忽略。
              }
            });
            appliedStates.clear();
          };
        }, "cot-live: reasoning preview translation");
      }

      loadPrefs();
      scheduleScan();
    }

    var inject = ["remote", "slots"];

    /**
     * 等官方的 cotTranslation Remote 挂载后，以比官方 UI（priority 0）和 Chat 默认
     * 正文（priority 100）更低的 priority 抢占单槽，成为思考链正文的唯一渲染者。
     */
    function apply(ctx) {
      ctx.inject(["remote.cotTranslation", "slots"], function (child) {
        child.slots.inject("conversation.chat.reasoning.body", function () {
          return child.slots.register(
            {
              name: "conversation.chat.reasoning.body",
              priority: -1000,
              inject: function (sessionId) {
                return {
                  translate: function (request, signal, stateless) {
                    var payload = Object.assign({}, request);
                    if (stateless !== true) payload.sessionId = sessionId;
                    return Promise.resolve(
                      child.remote.cotTranslation.translate(payload, signal)
                    ).then(function (result) {
                      if (!result.ok) throw result.error;
                      return result.value;
                    });
                  },
                  limits: function (signal) {
                    return Promise.resolve(
                      child.remote.cotTranslation.limits(signal)
                    ).then(function (result) {
                      if (!result.ok) throw result.error;
                      return result.value;
                    });
                  },
                };
              },
            },
            LiveReasoningBody
          );
        });
        setupPreviewTranslation(child);
      });
    }

    exports.apply = apply;
    exports.inject = inject;
    return module.exports;
  },
});
