// AtSignCLIPTextEncode 前端扩展
// 兼容ComfyUI新版Vue前端（独立包模式）
// v3.2 - 修复 GetNode/SetNode 内部批量系统的预览（按标题后缀匹配 LoadImage）

(function() {
    const LOG = "[AtSignRef]";
    let atSignNode = null; // 缓存的 AtSignCLIPTextEncode 节点引用

    // ── 核心工具：获取 ComfyApp 的 graph ──
    function getGraph() {
        // 新版 Vue 前端：window.comfyAPI.app.app.graph (Q.rootGraphInternal)
        const app = window.comfyAPI?.app?.app;
        if (app?.graph) return app.graph;

        // 也可以通过 canvas 获取
        if (app?.canvas?.graph) return app.canvas.graph;

        // 回退到 window.app 或 window.canvas
        if (window.app?.graph) return window.app.graph;
        if (window.canvas?.graph) return window.canvas.graph;

        return null;
    }

    // ── 找到所有 AtSignCLIPTextEncode 节点 ──
    function findAtSignNodes() {
        const graph = getGraph();
        if (!graph) return [];
        const nodes = graph._nodes;
        if (!Array.isArray(nodes)) return [];
        return nodes.filter(n => n && n.type === 'AtSignCLIPTextEncode');
    }

    // ── 找到与指定 textarea 关联的节点 ──
    function findNodeByTextarea(textEl) {
        try {
            const nodes = findAtSignNodes();
            for (const node of nodes) {
                if (!node.widgets) continue;
                for (const w of node.widgets) {
                    if (w.inputEl === textEl || w.element === textEl || w.canvas === textEl) {
                        console.log(LOG, `Found node ${node.id} for textarea via inputEl`);
                        return node;
                    }
                }
            }
            // 如果没找到，尝试按 widgets 名字匹配（只要只有一个 AtSign 节点）
            if (nodes.length === 1) {
                console.log(LOG, `No widget match, but only 1 AtSign node (${nodes[0].id}), using it directly`);
                return nodes[0];
            }
        } catch (e) {
            console.error(LOG, "findNodeByTextarea error:", e);
        }
        return null;
    }

    // ── 解析 map_config ──
    function parseMapConfig(configStr) {
        const map = {};
        const lines = (configStr || '').replace(/,/g, '\n').split('\n');
        for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed) continue;
            const m = trimmed.match(/@(\S+)\s*=\s*(\S+)/);
            if (m) map['@' + m[1].trim()] = m[2].trim().toLowerCase();
        }
        return map;
    }

    // ── 解析 img src ──
    function resolveImgSrc(imgData) {
        if (!imgData) return null;
        if (typeof imgData === 'string') return imgData;
        if (imgData instanceof HTMLImageElement) return imgData.currentSrc || imgData.src || null;
        if (typeof imgData === 'object') {
            if (imgData.currentSrc && typeof imgData.currentSrc === 'string') return imgData.currentSrc;
            if (imgData.src && typeof imgData.src === 'string') return imgData.src;
            if (imgData.url && typeof imgData.url === 'string') return imgData.url;
        }
        return null;
    }

    // ── 绘制图片 ──
    function drawImage(canvasEl, ctx, src) {
        if (!src) { drawFallback(ctx, '', '无图'); return; }
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => { 
            try { ctx.drawImage(img, 0, 0, 64, 64); } catch(e) {}
        };
        img.onerror = () => { 
            console.warn(LOG, "Image load failed:", src.substring(0, 80));
            drawFallback(ctx, '', '加载失败'); 
        };
        img.src = src;
    }

    // ── 回退文本 ──
    function drawFallback(ctx, label, status) {
        try {
            ctx.fillStyle = '#333';
            ctx.fillRect(0, 0, 64, 64);
            ctx.fillStyle = '#888';
            ctx.font = '11px sans-serif';
            ctx.textAlign = 'center';
            if (label) ctx.fillText(label, 32, 22);
            ctx.fillStyle = '#666';
            ctx.font = '10px sans-serif';
            ctx.fillText(status || '', 32, label ? 46 : 34);
        } catch(e) {}
    }

    // ── 策略1: imgs ──
    function tryImgs(canvasEl, ctx, fromNode, originSlot) {
        if (!fromNode.imgs?.length) return false;
        let idx = (originSlot != null) ? Math.min(originSlot, fromNode.imgs.length - 1) : 0;
        let src = resolveImgSrc(fromNode.imgs[idx]);
        if (!src && fromNode.imgs[0]) src = resolveImgSrc(fromNode.imgs[0]);
        if (src) { console.log(LOG, "Strategy1: imgs", src.substring(0,80)); drawImage(canvasEl, ctx, src); return true; }
        return false;
    }

    // ── 策略2: LoadImage widget ──
    function tryLoadImageWidget(canvasEl, ctx, fromNode) {
        const isLoadImage = fromNode.type === 'LoadImage' || 
                            fromNode.type === 'Image Load' ||
                            fromNode.type === '1hew_LoadImage';
        if (!isLoadImage) return false;

        const imgWidget = fromNode.widgets?.find(w => w.name === 'image' || w.name === 'file');
        if (!imgWidget) {
            drawFallback(ctx, fromNode.type, '文件未选');
            return true;
        }

        let filename = '';
        if (imgWidget.value != null) {
            if (typeof imgWidget.value === 'string') filename = imgWidget.value.trim();
            else if (typeof imgWidget.value === 'object' && imgWidget.value?.filename) filename = imgWidget.value.filename;
        }
        if (!filename && imgWidget.options?.value) {
            if (typeof imgWidget.options.value === 'string') filename = imgWidget.options.value.trim();
        }
        if (!filename && fromNode.files?.length && fromNode.files[0]?.name) {
            filename = fromNode.files[0].name;
        }

        if (!filename) {
            console.log(LOG, "LoadImage has no filename in widget");
            drawFallback(ctx, fromNode.type, '文件未选');
            return true;
        }

        const url = `/view?filename=${encodeURIComponent(filename)}&type=input&subfolder=&t=${Date.now()}`;
        console.log(LOG, `Strategy2: LoadImage URL`, url);
        drawImage(canvasEl, ctx, url);
        return true;
    }

    // ── 策略3: BFS 向上追溯 ──
    function tryBfs(canvasEl, ctx, fromNode, graph) {
        const visited = new Set();
        const queue = [fromNode];
        console.log(LOG, "Strategy3: BFS from", fromNode.type, fromNode.id);

        while (queue.length > 0) {
            const current = queue.shift();
            if (!current || visited.has(current.id)) continue;
            visited.add(current.id);

            const isLoadImage = current.type === 'LoadImage' || 
                                current.type === 'Image Load' ||
                                current.type === '1hew_LoadImage';

            if (isLoadImage) {
                console.log(LOG, `BFS found LoadImage ${current.id}`);
                if (tryImgs(canvasEl, ctx, current, 0)) return true;
                if (tryLoadImageWidget(canvasEl, ctx, current)) return true;
            }

            if (!isLoadImage && current.imgs?.length) {
                let src = resolveImgSrc(current.imgs[0]);
                if (src) { console.log(LOG, `BFS imgs from ${current.type}(${current.id})`); drawImage(canvasEl, ctx, src); return true; }
            }

            // 继续向上追溯
            if (current.inputs && graph) {
                for (const inp of current.inputs) {
                    if (inp?.link != null && inp.link !== -1) {
                        let link;
                        try { link = graph.links[inp.link] || graph._links?.get(inp.link); } catch(e) {}
                        if (link) {
                            const upNode = graph._nodes?.find(n => n && n.id === link.origin_id);
                            if (upNode && !visited.has(upNode.id)) queue.push(upNode);
                        }
                    }
                }
            }
        }
        return false;
    }

    // ── 策略4: 通过端口号匹配 LoadImage 标题后缀 ──
    // 支持工作流如：
    //   LoadImage title="角色A=1"  → 端口 "1"
    //   LoadImage title="背景=bg"  → 端口 "background"
    //   LoadImage title="角色B=2"  → 端口 "2"
    //   LoadImage title="我的图"   → 端口不匹配（跳过）
    function tryMatchLoadImageByTitle(canvasEl, ctx, graph, inputName) {
        console.log(LOG, `Strategy4: matching LoadImage by title for port "${inputName}"`);
        if (!graph?._nodes) return false;

        // 统一端口名
        const portKey = inputName === 'background' ? 'bg' : inputName;

        for (const n of graph._nodes) {
            if (!n) continue;
            const isLoadImage = n.type === 'LoadImage' || 
                                n.type === 'Image Load' ||
                                n.type === '1hew_LoadImage';
            if (!isLoadImage) continue;

            const title = n.title || '';
            // 检查标题是否以 "=端口" 结尾
            // 格式：任意名字=1  或  任意名字=bg
            const eqIdx = title.lastIndexOf('=');
            if (eqIdx === -1 || eqIdx >= title.length - 1) continue;

            const suffix = title.substring(eqIdx + 1).trim().toLowerCase();
            if (suffix === portKey || suffix === inputName) {
                console.log(LOG, `Strategy4: matched LoadImage ${n.id} "${title}" for port "${inputName}"`);
                // 先试 imgs
                if (tryImgs(canvasEl, ctx, n, 0)) return true;
                // 再试 widget
                if (tryLoadImageWidget(canvasEl, ctx, n)) return true;
                // 有 imgs 但都失败了？至少画个fallback
                drawFallback(ctx, inputName, '图片加载中');
                return true;
            }
        }

        console.log(LOG, `Strategy4: no LoadImage matched for port "${inputName}"`);
        return false;
    }

    // ── 辅助：从 inputs/links 提取 inputName 对应的上游节点 ──
    function getFromNodeForInput(node, inputName, graph) {
        if (!node?.inputs?.length || !graph) return null;

        const inputSlot = node.inputs.findIndex(inp => inp && inp.name === inputName);
        if (inputSlot === -1) return null;

        const linkId = node.inputs[inputSlot].link;
        if (linkId == null || linkId === -1) return null;

        let linkData = null;
        try { linkData = graph.links[linkId]; } catch(e) {}
        if (!linkData) { try { linkData = graph._links?.get(linkId); } catch(e) {} }
        if (!linkData) return null;

        const fromNode = graph._nodes?.find(n => n && n.id === linkData.origin_id);
        return fromNode || null;
    }

    // ── 加载预览图片 ──
    function loadPreviewImage(imgCanvas, ctx, node, inputName) {
        try {
            const graph = getGraph();
            if (!graph) {
                console.warn(LOG, "Graph not ready");
                drawFallback(ctx, inputName, '图未就绪');
                return;
            }

            if (!node?.inputs?.length) {
                console.warn(LOG, "Node has no inputs");
                drawFallback(ctx, inputName, '无输入');
                return;
            }

            // 调试日志：节点输入概览
            const inputsInfo = node.inputs.map(i => ({ n: i?.name, l: i?.link, t: i?.type }));
            console.log(LOG, `Node ${node.id} inputs:`, JSON.stringify(inputsInfo));

            const inputSlot = node.inputs.findIndex(inp => inp && inp.name === inputName);
            if (inputSlot === -1) {
                console.warn(LOG, `Input "${inputName}" not found in node inputs`);
                // 找不到 input 定义？试试策略4
                if (tryMatchLoadImageByTitle(imgCanvas, ctx, graph, inputName)) return;
                drawFallback(ctx, inputName, '未连接');
                return;
            }

            const linkId = node.inputs[inputSlot].link;
            console.log(LOG, `Input ${inputName} slot=${inputSlot} linkId=${linkId}`);

            if (linkId === null || linkId === undefined || linkId === -1) {
                console.warn(LOG, "Input not connected:", inputName);
                // 未连线：用策略4按标题匹配
                if (tryMatchLoadImageByTitle(imgCanvas, ctx, graph, inputName)) return;
                drawFallback(ctx, inputName, '未连接');
                return;
            }

            // 获取 link 数据
            let linkData = null;
            try {
                linkData = graph.links[linkId];
                console.log(LOG, `Link ${linkId} data:`, JSON.stringify({ origin_id: linkData?.origin_id, origin_slot: linkData?.origin_slot, target_id: linkData?.target_id }));
            } catch (e) {
                console.warn(LOG, "Failed to access graph.links:", e);
                try { linkData = graph._links?.get(linkId); } catch(e2) {}
            }

            if (!linkData) {
                console.warn(LOG, "Link data lost for linkId:", linkId);
                // 链路丢了？试试按标题
                if (tryMatchLoadImageByTitle(imgCanvas, ctx, graph, inputName)) return;
                drawFallback(ctx, inputName, '链路丢失');
                return;
            }

            const fromNodeId = linkData.origin_id;
            const fromNode = graph._nodes?.find(n => n && n.id === fromNodeId);
            if (!fromNode) {
                console.warn(LOG, "Source node not found for id:", fromNodeId);
                if (tryMatchLoadImageByTitle(imgCanvas, ctx, graph, inputName)) return;
                drawFallback(ctx, inputName, '源节点未找到');
                return;
            }

            console.log(LOG, `Tracing: ${fromNode.type}(${fromNodeId}) → ${inputName}`);

            // ── 策略1: imgs ──
            const originSlot = linkData.origin_slot;
            if (tryImgs(imgCanvas, ctx, fromNode, originSlot)) return;

            // ── 策略2: LoadImage widget ──
            if (tryLoadImageWidget(imgCanvas, ctx, fromNode)) return;

            // ── 策略3: BFS 向上找 ──
            if (tryBfs(imgCanvas, ctx, fromNode, graph)) return;

            // ── 策略4: 按标题匹配 LoadImage ──
            if (tryMatchLoadImageByTitle(imgCanvas, ctx, graph, inputName)) return;

            // ── 全部失败 ──
            console.warn(LOG, `No preview for ${inputName} from ${fromNode.type}`);
            drawFallback(ctx, inputName, '预览不可用');
        } catch (e) {
            console.error(LOG, "loadPreviewImage error:", e);
            try { drawFallback(ctx, inputName || '?', '错误'); } catch(e2) {}
        }
    }

    // ── 弹出浮层 ──
    function showPopup(textEl, node) {
        const existing = document.querySelector('.atsign-popup-overlay');
        if (existing) existing.remove();

        const mapConfigWidget = node.widgets?.find(w => w.name === 'map_config');
        if (!mapConfigWidget) {
            console.warn(LOG, "No map_config widget on node");
            return;
        }

        const roleMap = parseMapConfig(mapConfigWidget.value);
        const roleNames = Object.keys(roleMap);
        if (roleNames.length === 0) {
            console.warn(LOG, "Empty role map");
            return;
        }

        console.log(LOG, "Showing popup for", roleNames.length, "roles:", Object.entries(roleMap).map(([k,v]) => `${k}=${v}`).join(', '));

        const rect = textEl.getBoundingClientRect();
        const overlay = document.createElement('div');
        overlay.className = 'atsign-popup-overlay';
        overlay.style.cssText = `
            position: fixed;
            background: #2a2a2a;
            border: 1px solid #555;
            border-radius: 8px;
            padding: 10px;
            z-index: 99999;
            box-shadow: 0 4px 20px rgba(0,0,0,0.5);
            display: flex;
            flex-wrap: wrap;
            gap: 8px;
            max-width: 420px;
            left: ${Math.max(10, Math.min(rect.left, window.innerWidth - 430))}px;
            top: ${rect.bottom + 4}px;
            min-width: 180px;
        `;

        roleNames.forEach((name) => {
            const port = roleMap[name];
            const inputName = port === 'bg' ? 'background' : port;

            const item = document.createElement('div');
            item.style.cssText = `
                display: flex;
                flex-direction: column;
                align-items: center;
                cursor: pointer;
                padding: 4px;
                border-radius: 6px;
                transition: background 0.15s;
                width: 72px;
            `;
            item.onmouseenter = () => { item.style.background = '#444'; };
            item.onmouseleave = () => { item.style.background = 'transparent'; };

            const imgCanvas = document.createElement('canvas');
            imgCanvas.width = 64;
            imgCanvas.height = 64;
            imgCanvas.style.cssText = `
                width: 64px;
                height: 64px;
                border-radius: 4px;
                border: 2px solid #555;
                background: #1a1a1a;
                display: block;
            `;

            const ctx = imgCanvas.getContext('2d');
            loadPreviewImage(imgCanvas, ctx, node, inputName);

            const label = document.createElement('div');
            label.textContent = name;
            label.style.cssText = `
                font-size: 11px;
                color: #ccc;
                margin-top: 4px;
                text-align: center;
                max-width: 66px;
                overflow: hidden;
                text-overflow: ellipsis;
                white-space: nowrap;
            `;

            item.appendChild(imgCanvas);
            item.appendChild(label);

            item.onclick = function() {
                const val = textEl.value;
                const cursorPos = textEl.selectionStart;
                let insertText = name + ' ';
                let start = cursorPos;

                if (cursorPos > 0 && val[cursorPos - 1] === '@') {
                    start = cursorPos - 1;
                } else if (cursorPos > 0) {
                    const beforeText = val.substring(0, cursorPos);
                    const lastAt = beforeText.lastIndexOf('@');
                    if (lastAt >= 0) {
                        const afterAt = beforeText.substring(lastAt + 1);
                        if (!afterAt.includes(' ') && !afterAt.includes('\n')) start = lastAt;
                    }
                }

                textEl.setRangeText(insertText, start, cursorPos, 'end');
                textEl.focus();
                textEl.dispatchEvent(new Event('input', { bubbles: true }));
                if (overlay.parentNode) overlay.remove();
            };

            overlay.appendChild(item);
        });

        document.body.appendChild(overlay);

        const closeHandler = function(e) {
            if (!overlay.contains(e.target) && e.target !== textEl) {
                if (overlay.parentNode) overlay.remove();
                document.removeEventListener('click', closeHandler);
                document.removeEventListener('focusin', closeHandler);
            }
        };
        setTimeout(() => {
            document.addEventListener('click', closeHandler);
            document.addEventListener('focusin', closeHandler);
        }, 10);
    }

    // ── 观察并绑定 textarea ──
    function bindTextarea(textEl) {
        if (textEl.dataset.atsignInited) return;
        textEl.dataset.atsignInited = '1';

        function handleAt() {
            console.log(LOG, "@ detected, finding node...");
            const node = findNodeByTextarea(textEl);
            if (!node) {
                console.warn(LOG, "No AtSign node found for textarea");
                return;
            }
            console.log(LOG, `Found node ${node.id}, showing popup`);
            showPopup(textEl, node);
        }

        textEl.addEventListener('input', function() {
            const val = this.value;
            const cursorPos = this.selectionStart || 0;
            if (cursorPos > 0 && val[cursorPos - 1] === '@') handleAt();
        });

        textEl.addEventListener('click', function() {
            const val = this.value;
            const cursorPos = this.selectionStart || 0;
            if (cursorPos > 0 && val[cursorPos - 1] === '@') handleAt();
        });

        textEl.addEventListener('keyup', function(e) {
            if (e.key.startsWith('Arrow')) {
                const val = this.value;
                const cursorPos = this.selectionStart || 0;
                if (cursorPos > 0 && val[cursorPos - 1] === '@') handleAt();
            }
        });
    }

    // ── 扫描并绑定所有 textarea ──
    function scanTextareas() {
        const textareas = document.querySelectorAll('textarea');
        textareas.forEach(bindTextarea);
    }

    // ── 初始化 ──
    function init() {
        console.log(LOG, "Initializing v3.2...");

        // 立即扫描
        scanTextareas();

        // 定期扫描
        setInterval(scanTextareas, 2000);

        // MutationObserver 监控 textarea 新增
        if (window.MutationObserver) {
            const observer = new MutationObserver(() => {
                // 如果有未初始化的 textarea 就扫描
                const all = document.querySelectorAll('textarea');
                const inited = document.querySelectorAll('textarea[data-atsign-inited]');
                if (inited.length < all.length) {
                    scanTextareas();
                }
            });
            observer.observe(document.body, { childList: true, subtree: true });
        }

        console.log(LOG, "Initialization complete");
    }

    // ── 启动 ──
    function waitForReady(retries) {
        if (retries <= 0) {
            console.warn(LOG, "Timeout waiting for graph/textareas, init anyway");
            init();
            return;
        }

        const graph = getGraph();
        const textareas = document.querySelectorAll('textarea').length;

        if (graph && graph._nodes) {
            console.log(LOG, `Graph ready with ${graph._nodes.length} nodes, textareas: ${textareas}`);
            if (textareas > 0) {
                init();
            } else {
                // 有图但没有 textarea，再等等
                setTimeout(() => waitForReady(retries - 1), 1000);
            }
        } else {
            // 等 graph 或 textarea
            if (textareas > 0 && !graph) {
                console.log(LOG, "Textareas exist but no graph yet, waiting...");
            }
            setTimeout(() => waitForReady(retries - 1), 1000);
        }
    }

    // 启动
    console.log(LOG, "Module loaded, starting waitForReady...");
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', () => waitForReady(90));
    } else {
        waitForReady(90);
    }
})();
