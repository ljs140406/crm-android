/*!
 * 安卓壳增强脚本（只在 Capacitor App 内生效，网页/桌面端不加载此文件）
 *
 *  1) 应用内更新：拉 GitHub / Gitee Releases 最新版，比对版本号，有新版就弹窗；
 *     下载交给原生 ApkUpdater 插件（系统 DownloadManager）→ 公共「下载」目录 +
 *     通知栏进度 + 下载完成自动拉起系统安装器
 *  2) 侧边栏底部显示当前版本号 + 「检查更新」入口
 *  3) 安卓物理返回键：优先关闭浮层 → 再按一次退出（避免误退出丢失编辑）
 *
 * 本文件不依赖源 HTML 的任何 CSS，样式全部内联，确保跟主程序零冲突。
 */
(function () {
    'use strict';

    // ---------------------------------------------------------------
    // 配置
    // ---------------------------------------------------------------
    // __APP_VERSION__ 会在 GitHub Actions 构建时被替换成真实版本号
    var APP_VERSION = '__APP_VERSION__';
    // 注意：GitHub 与 Gitee 的 owner 不同（GitHub=ljs140406，Gitee=lij140406），
    // 勿复用同一个 REPO 变量——曾因复用导致 Gitee 检查 URL 404、更新永远只走 GitHub。
    var REPO = 'ljs140406/crm-android';        // GitHub（兜底源）
    var GITEE_REPO = 'lij140406/crm-android';  // Gitee（国内快速源，优先）
    // 双源检查：GitHub 兜底，Gitee 下载更快（国内）
    var API_LATEST_GITHUB = 'https://api.github.com/repos/' + REPO + '/releases/latest';
    var API_LATEST_GITEE = 'https://gitee.com/api/v5/repos/' + GITEE_REPO + '/releases/latest';
    var SKIP_KEY = 'crm_android_skip_version';
    var LAST_CHECK_KEY = 'crm_android_last_check';
    var AUTO_CHECK_INTERVAL = 6 * 60 * 60 * 1000; // 自动检查最多 6 小时一次

    if (APP_VERSION.indexOf('__') === 0) {
        // 未经 CI 替换（本地直接打开 www/index.html 调试时），降级为开发态
        APP_VERSION = '0.0.0-dev';
    }

    // ---------------------------------------------------------------
    // 小工具
    // ---------------------------------------------------------------
    function cmpVersion(a, b) {
        var pa = String(a).replace(/^v/i, '').split(/[.\-+]/);
        var pb = String(b).replace(/^v/i, '').split(/[.\-+]/);
        for (var i = 0; i < Math.max(pa.length, pb.length); i++) {
            var na = parseInt(pa[i], 10);
            var nb = parseInt(pb[i], 10);
            if (isNaN(na)) na = 0;
            if (isNaN(nb)) nb = 0;
            if (na > nb) return 1;
            if (na < nb) return -1;
        }
        return 0;
    }

    function toast(msg, ms) {
        var el = document.createElement('div');
        el.textContent = msg;
        el.style.cssText = [
            'position:fixed', 'left:50%', 'bottom:calc(72px + env(safe-area-inset-bottom,0px))',
            'transform:translateX(-50%)', 'background:rgba(17,24,39,.92)', 'color:#fff',
            'padding:10px 18px', 'border-radius:22px', 'font-size:14px', 'z-index:2147483000',
            'max-width:80vw', 'text-align:center', 'pointer-events:none',
            'box-shadow:0 4px 20px rgba(0,0,0,.25)'
        ].join(';');
        document.body.appendChild(el);
        setTimeout(function () {
            el.style.transition = 'opacity .3s';
            el.style.opacity = '0';
            setTimeout(function () { el.remove(); }, 320);
        }, ms || 1800);
    }

    function openExternal(url) {
        // v1.1.95：优先走原生 ExternalLink 插件（Intent.ACTION_VIEW 拉系统浏览器），
        // Capacitor WebView 下 window.open('_blank') 不可靠，容易静默失败。
        try {
            var ext = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.ExternalLink;
            if (ext && typeof ext.open === 'function') { ext.open({ url: url }); return; }
        } catch (e) {}
        try {
            window.open(url, '_blank');
        } catch (e) {
            location.href = url;
        }
    }

    // ---------------------------------------------------------------
    // 下载进度条（自绘，常驻底部，替代刷屏 toast）
    // ---------------------------------------------------------------
    var progWrap = null, progBar = null, progTxt = null;

    function showProgress(text) {
        if (progWrap) { setProgress(-1, text); return; }
        progWrap = document.createElement('div');
        progWrap.style.cssText = [
            'position:fixed', 'left:12px', 'right:12px',
            'bottom:calc(72px + env(safe-area-inset-bottom,0px))',
            'background:rgba(17,24,39,.94)', 'color:#fff', 'padding:12px 16px 14px',
            'border-radius:14px', 'z-index:2147483200', 'font-size:13px',
            'box-shadow:0 6px 24px rgba(0,0,0,.3)'
        ].join(';');
        progTxt = document.createElement('div');
        progTxt.style.cssText = 'margin-bottom:8px;line-height:1.5';
        progTxt.textContent = text || '正在下载…';
        var track = document.createElement('div');
        track.style.cssText = 'height:5px;border-radius:3px;background:rgba(255,255,255,.22);overflow:hidden';
        progBar = document.createElement('div');
        progBar.style.cssText = 'height:100%;width:0%;background:#818cf8;transition:width .25s';
        track.appendChild(progBar);
        progWrap.appendChild(progTxt);
        progWrap.appendChild(track);
        document.body.appendChild(progWrap);
    }

    function setProgress(pct, text) {
        if (!progWrap) showProgress(text);
        if (text && progTxt) progTxt.textContent = text;
        if (progBar) {
            if (pct >= 0) progBar.style.width = Math.max(2, Math.min(100, pct)) + '%';
            else progBar.style.width = '30%';
        }
    }

    function hideProgress(delay) {
        var w = progWrap;
        progWrap = null; progBar = null; progTxt = null;
        if (!w) return;
        setTimeout(function () {
            w.style.transition = 'opacity .3s';
            w.style.opacity = '0';
            setTimeout(function () { try { w.remove(); } catch (e) {} }, 320);
        }, delay || 0);
    }

    function fmtMB(n) {
        return (n / 1048576).toFixed(1) + 'MB';
    }

    // ---------------------------------------------------------------
    // 下载 APK：走原生 ApkUpdater 插件（系统 DownloadManager）
    //
    // 为什么必须原生（历史踩坑，勿回退）：
    //  · Filesystem 的 Directory 枚举【没有 DOWNLOADS】，传 'DOWNLOADS' 是非法值直接 reject；
    //  · 退 DOCUMENTS 在 Android 10+ 需要 publicStorage 权限，同样失败；
    //  · 再退 blob: + <a download>：Capacitor WebView 没有 DownloadListener，下载被静默丢弃，
    //    表现为「提示下载完成，但既没有安装弹窗、也找不到文件」；
    //  · 退 openExternal(直链) 会被 Gitee 的 Content-Type: application/zip 污染成 .apk.zip。
    // DownloadManager 一次解决：公共「下载」目录可见 + 系统通知带进度 + 完成自动拉起安装器。
    // ---------------------------------------------------------------
    var apkBound = false;
    var lastApkPath = '';

    function bindApkListeners(P) {
        if (apkBound || typeof P.addListener !== 'function') return;
        apkBound = true;

        P.addListener('apkProgress', function (e) {
            e = e || {};
            if (e.status === 'failed') {
                hideProgress();
                toast('下载失败（错误码 ' + (e.reason || '未知') + '），请检查网络后重试', 4200);
                return;
            }
            if (e.status === 'success') {
                setProgress(100, '下载完成，正在打开安装界面…');
                return;
            }
            var pct = typeof e.percent === 'number' ? e.percent : -1;
            var txt = e.status === 'paused' ? '下载已暂停，等待网络…' : '正在下载新版本…';
            if (e.total > 0) txt += '  ' + fmtMB(e.bytes || 0) + ' / ' + fmtMB(e.total);
            else if (e.bytes > 0) txt += '  ' + fmtMB(e.bytes);
            setProgress(pct, txt + (pct >= 0 ? '  ' + pct + '%' : ''));
        });

        P.addListener('apkDownloaded', function (e) {
            lastApkPath = (e && e.path) || '';
        });

        P.addListener('apkInstallLaunched', function () {
            hideProgress(800);
        });

        P.addListener('apkNeedInstallPermission', function () {
            hideProgress();
            toast('请在刚打开的系统设置里允许「安装未知应用」，返回本应用后会自动继续安装', 6500);
        });

        P.addListener('apkInstallError', function (e) {
            hideProgress();
            var tip = lastApkPath
                ? '安装包已下载到：' + lastApkPath + '，请到文件管理器点开安装'
                : '安装包已在「下载」目录，请到文件管理器点开安装';
            toast(tip + '（' + ((e && e.message) || '无法自动打开安装器') + '）', 7000);
        });
    }

    function downloadApk(url, version, htmlUrl) {
        var Cap = window.Capacitor;
        var P = Cap && Cap.Plugins && Cap.Plugins.ApkUpdater;
        var v = String(version || APP_VERSION).replace(/^v/i, '');
        var fileName = 'crm-android-' + v + '.apk';

        if (P && typeof P.download === 'function') {
            bindApkListeners(P);
            showProgress('正在准备下载…');
            P.download({ url: url, fileName: fileName })
                .then(function (r) {
                    setProgress(-1, '已开始下载，可在通知栏查看进度');
                    if (r && r.publicDownloads === false) lastApkPath = '';
                })
                .catch(function (e) {
                    hideProgress();
                    toast('启动下载失败：' + ((e && e.message) || e), 4200);
                });
            return;
        }

        // 旧壳（未含 ApkUpdater 插件）兜底：CapacitorHttp 拉字节 + Filesystem 写合法目录，
        // 只能提示路径、无法自动拉起安装器。
        legacyDownloadApk(url, fileName, htmlUrl);
    }

    function legacyDownloadApk(url, fileName, htmlUrl) {
        var Cap = window.Capacitor;
        var Http = Cap && Cap.Plugins && Cap.Plugins.CapacitorHttp;
        var FS = Cap && Cap.Plugins && Cap.Plugins.Filesystem;

        if (!Http || typeof Http.request !== 'function' || !FS || typeof FS.writeFile !== 'function') {
            // 连原生 HTTP/文件都没有：只能打开 Release 页让用户手动下载（用 GitHub 页，避免 Gitee 的 zip 后缀问题）
            if (htmlUrl) {
                toast('当前版本无法自动下载，已为你打开发布页，请手动下载 APK', 5000);
                openExternal(htmlUrl);
            } else {
                toast('当前环境不支持自动下载，请到「关于」页手动复制下载链接', 4000);
            }
            return;
        }

        showProgress('正在下载安装包…');
        Http.request({ method: 'GET', url: url, headers: {}, timeout: 180000 })
            .then(function (resp) {
                var b64 = toBase64(resp && resp.data);
                if (!b64) { hideProgress(); toast('下载失败：未能解析安装包数据', 4000); return; }
                // 只用枚举里真实存在的目录（EXTERNAL = 应用外部私有目录，无需任何权限）
                return FS.writeFile({ path: fileName, data: b64, directory: 'EXTERNAL', recursive: true })
                    .then(function (r) {
                        hideProgress();
                        var p = (r && r.uri) ? String(r.uri).replace(/^file:\/\//, '') : fileName;
                        toast('安装包已保存：' + p + '，请到文件管理器点开安装', 8000);
                    });
            })
            .catch(function (e) {
                hideProgress();
                toast('下载失败：' + (e && e.message ? e.message : e), 4000);
            });
    }

    // 把 CapacitorHttp 返回的多种二进制形态统一成 base64 字符串
    function toBase64(data) {
        if (typeof data === 'string' && data) return data;            // 通常是 base64
        if (data instanceof Uint8Array) return uint8ToBase64(data);
        if (data && typeof data === 'object' && typeof data.byteLength === 'number') return uint8ToBase64(new Uint8Array(data)); // ArrayBuffer
        if (data && Array.isArray(data)) return uint8ToBase64(new Uint8Array(data));
        return null;
    }

    function uint8ToBase64(u8) {
        var bin = '';
        var chunk = 0x8000;
        for (var i = 0; i < u8.length; i += chunk) {
            bin += String.fromCharCode.apply(null, u8.subarray(i, i + chunk));
        }
        return btoa(bin);
    }

    // ---------------------------------------------------------------
    // 更新弹窗（自绘）
    // ---------------------------------------------------------------
    var overlayEl = null;

    function closeUpdateModal() {
        if (overlayEl) {
            overlayEl.remove();
            overlayEl = null;
        }
    }

    function isUpdateModalOpen() {
        return !!overlayEl;
    }

    function showUpdateModal(info) {
        closeUpdateModal();
        var apkUrl = info.apkUrl;
        var notes = (info.body || '').trim();
        if (notes.length > 400) notes = notes.slice(0, 400) + '…';

        overlayEl = document.createElement('div');
        overlayEl.style.cssText = [
            'position:fixed', 'inset:0', 'background:rgba(0,0,0,.5)', 'z-index:2147483100',
            'display:flex', 'align-items:center', 'justify-content:center', 'padding:20px',
            '-webkit-tap-highlight-color:transparent'
        ].join(';');

        var card = document.createElement('div');
        card.style.cssText = [
            'background:#fff', 'border-radius:16px', 'width:100%', 'max-width:360px',
            'overflow:hidden', 'box-shadow:0 20px 50px rgba(0,0,0,.3)',
            'font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"Helvetica Neue",Arial,"PingFang SC","Microsoft YaHei",sans-serif'
        ].join(';');

        var head = document.createElement('div');
        head.style.cssText = 'background:linear-gradient(135deg,#4f46e5,#6366f1);color:#fff;padding:18px 20px';
        head.innerHTML = '<div style="font-size:17px;font-weight:600">发现新版本</div>' +
            '<div style="font-size:13px;opacity:.9;margin-top:4px">当前 v' + APP_VERSION +
            ' &nbsp;→&nbsp; 最新 v' + info.version + '</div>';

        var body = document.createElement('div');
        body.style.cssText = 'padding:16px 20px;max-height:40vh;overflow:auto;color:#374151;font-size:14px;line-height:1.65';
        if (notes) {
            var pre = document.createElement('div');
            pre.style.cssText = 'white-space:pre-wrap;word-break:break-word';
            pre.textContent = notes;
            body.appendChild(pre);
        } else {
            body.textContent = '本次更新包含功能改进与问题修复，建议更新。';
        }

        var tip = document.createElement('div');
        tip.style.cssText = 'padding:0 20px 4px;color:#9ca3af;font-size:12px;line-height:1.6';
        tip.textContent = '点「下载新版本」由系统下载器下载，完成后会自动弹出安装界面；安装包同时保存在手机「下载」目录。覆盖安装数据不会丢失。';
        body.appendChild(tip);

        var foot = document.createElement('div');
        foot.style.cssText = 'display:flex;gap:10px;padding:14px 20px 18px';

        function mkBtn(text, primary) {
            var b = document.createElement('button');
            b.textContent = text;
            b.style.cssText = [
                'flex:1', 'border:none', 'border-radius:10px', 'padding:12px 0',
                'font-size:15px', 'font-weight:500', 'cursor:pointer',
                primary ? 'background:#4f46e5;color:#fff' : 'background:#f3f4f6;color:#4b5563'
            ].join(';');
            return b;
        }

        var later = mkBtn('稍后再说', false);
        later.onclick = closeUpdateModal;

        var skip = document.createElement('button');
        skip.textContent = '跳过此版本';
        skip.style.cssText = 'display:block;width:100%;border:none;background:none;color:#9ca3af;font-size:13px;padding:0 0 14px;cursor:pointer';
        skip.onclick = function () {
            try { localStorage.setItem(SKIP_KEY, info.version); } catch (e) {}
            closeUpdateModal();
            toast('已跳过 v' + info.version + '，下次有更新版本再提醒');
        };

        // 历次更新日志：打开主程序的更新日志弹窗（含全部历史版本）
        var changelog = document.createElement('button');
        changelog.textContent = '查看历次更新日志';
        changelog.style.cssText = 'display:block;width:100%;border:none;background:none;color:#4f46e5;font-size:13px;padding:0 0 14px;cursor:pointer';
        changelog.onclick = function () {
            closeUpdateModal();
            try {
                if (window._crm && typeof window._crm.openChangelog === 'function') {
                    window._crm.openChangelog();
                } else {
                    toast('更新日志暂不可用', 1600);
                }
            } catch (e) { toast('更新日志打开失败', 1600); }
        };

        var go = mkBtn('下载新版本', true);
        go.onclick = function () {
            closeUpdateModal();
            if (apkUrl) {
                // 走原生 DownloadManager：文件名强制 .apk（绕开 Gitee 的 zip Content-Type），
                // 落公共「下载」目录 + 系统通知带进度 + 完成自动拉起安装器
                downloadApk(apkUrl, info.version, info.htmlUrl);
            } else {
                openExternal(info.htmlUrl);
            }
        };

        foot.appendChild(later);
        foot.appendChild(go);
        card.appendChild(head);
        card.appendChild(body);
        card.appendChild(foot);
        card.appendChild(skip);
        card.appendChild(changelog);
        overlayEl.appendChild(card);
        overlayEl.addEventListener('click', function (e) {
            if (e.target === overlayEl) closeUpdateModal();
        });
        document.body.appendChild(overlayEl);
    }

    // ---------------------------------------------------------------
    // 检查更新（GitHub + Gitee 双源，下载优先 Gitee 以提速）
    // ---------------------------------------------------------------
    var checking = false;

    function fetchJson(url) {
        return fetch(url, {
            headers: { Accept: 'application/json' },
            cache: 'no-store'
        }).then(function (r) {
            if (!r.ok) throw new Error('HTTP ' + r.status);
            return r.json();
        });
    }

    // 把 release JSON 归一化为 {version, body, apkUrl, htmlUrl}
    function parseRelease(j) {
        var tag = String(j.tag_name || j.name || '').replace(/^v/i, '');
        var apk = null;
        (j.assets || []).forEach(function (a) {
            if (!apk && /\.apk$/i.test(a.name || '')) apk = a.browser_download_url;
        });
        return { version: tag, body: j.body || '', apkUrl: apk, htmlUrl: j.html_url || '' };
    }

    function checkUpdate(manual) {
        if (checking) return;
        checking = true;
        if (manual) toast('正在检查更新…', 1200);

        // 两个源并行查，任一失败都降级为 null，不影响另一源
        var pGithub = fetchJson(API_LATEST_GITHUB).then(parseRelease).catch(function () { return null; });
        var pGitee = fetchJson(API_LATEST_GITEE).then(parseRelease).catch(function () { return null; });

        Promise.all([pGithub, pGitee]).then(function (res) {
            try { localStorage.setItem(LAST_CHECK_KEY, String(Date.now())); } catch (e) {}
            var github = res[0], gitee = res[1];

            // 取较新版本；Gitee 与 GitHub 同版本时优先 Gitee
            var best = null;
            if (github && cmpVersion(github.version, APP_VERSION) > 0) best = github;
            if (gitee && cmpVersion(gitee.version, APP_VERSION) > 0 &&
                (!best || cmpVersion(gitee.version, best.version) >= 0)) {
                best = gitee;
            }

            if (best) {
                // 下载链接优先 Gitee：若较新版本来自 GitHub，但 Gitee 也有同版本 APK，则改用 Gitee 直链
                var dl = best.apkUrl;
                if (best === github && gitee && gitee.apkUrl &&
                    cmpVersion(gitee.version, best.version) >= 0) {
                    dl = gitee.apkUrl;
                }
                var skipped = '';
                try { skipped = localStorage.getItem(SKIP_KEY) || ''; } catch (e) {}
                if (!manual && skipped && cmpVersion(best.version, skipped) <= 0) { checking = false; return; }
                showUpdateModal({
                    version: best.version,
                    body: best.body,
                    apkUrl: dl,
                    htmlUrl: best.htmlUrl
                });
            } else if (manual) {
                toast('已是最新版本 v' + APP_VERSION, 2000);
            }
            checking = false;
        }).catch(function (e) {
            if (manual) toast('检查更新失败：' + (e && e.message ? e.message : '网络异常'), 2600);
            checking = false;
        });
    }

    // ---------------------------------------------------------------
    // 侧边栏底部：版本号 + 检查更新入口
    // ---------------------------------------------------------------
    function mountSidebarEntry() {
        var footer = document.querySelector('.sidebar-footer');
        if (!footer || footer.querySelector('#androidUpdateBtn')) return;

        var vi = footer.querySelector('.version-info');
        if (vi) vi.textContent = 'V' + APP_VERSION + ' 数据存于本机';

        var btn = document.createElement('button');
        btn.id = 'androidUpdateBtn';
        btn.textContent = '检查更新';
        btn.style.cssText = [
            'display:block', 'width:100%', 'margin-top:8px', 'padding:8px 0',
            'border:1px solid rgba(148,163,184,.45)', 'border-radius:8px',
            'background:transparent', 'color:inherit', 'opacity:.85',
            'font-size:13px', 'cursor:pointer'
        ].join(';');
        btn.onclick = function (e) {
            e.stopPropagation();
            checkUpdate(true);
        };
        footer.appendChild(btn);

        // 更新日志入口：与「检查更新」并排，打开主程序的更新日志弹窗（历次版本可查）
        var logBtn = document.createElement('button');
        logBtn.id = 'androidChangelogBtn';
        logBtn.textContent = '更新日志';
        logBtn.style.cssText = [
            'display:block', 'width:100%', 'margin-top:6px', 'padding:8px 0',
            'border:1px solid rgba(148,163,184,.45)', 'border-radius:8px',
            'background:transparent', 'color:inherit', 'opacity:.85',
            'font-size:13px', 'cursor:pointer'
        ].join(';');
        logBtn.onclick = function (e) {
            e.stopPropagation();
            try {
                if (window._crm && typeof window._crm.openChangelog === 'function') {
                    window._crm.openChangelog();
                } else {
                    toast('更新日志暂不可用', 1600);
                }
            } catch (err) { toast('更新日志打开失败', 1600); }
        };
        footer.appendChild(logBtn);
    }

    // ---------------------------------------------------------------
    // 安卓返回键
    // ---------------------------------------------------------------
    var backOnce = false;

    function anyOverlayOpen() {
        return document.querySelector(
            '.modal-overlay.show, #sidebar.show, #searchOverlay.show, #detailMoreMenu.show'
        );
    }

    function setupBackButton() {
        var Cap = window.Capacitor;
        var CapApp = Cap && Cap.Plugins && Cap.Plugins.App;
        if (!CapApp || !CapApp.addListener) return false;

        CapApp.addListener('backButton', function () {
            // 1) 自绘的更新弹窗
            if (isUpdateModalOpen()) {
                closeUpdateModal();
                return;
            }
            // 2) 主程序的浮层：复用其已有的 ESC 关闭逻辑
            if (anyOverlayOpen()) {
                document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
                return;
            }
            // 3) 再按一次退出
            if (backOnce) {
                try { CapApp.exitApp(); } catch (e) {}
            } else {
                backOnce = true;
                toast('再按一次返回键退出', 1600);
                setTimeout(function () { backOnce = false; }, 1800);
            }
        });
        return true;
    }

    // ---------------------------------------------------------------
    // 启动
    // ---------------------------------------------------------------
    function boot() {
        mountSidebarEntry();

        // Capacitor 桥可能比页面脚本稍晚就绪，重试若干次
        var tries = 0;
        (function tryBack() {
            if (setupBackButton()) return;
            if (++tries < 20) setTimeout(tryBack, 250);
        })();

        // 启动后静默检查（限频）
        setTimeout(function () {
            var last = 0;
            try { last = parseInt(localStorage.getItem(LAST_CHECK_KEY) || '0', 10) || 0; } catch (e) {}
            if (Date.now() - last > AUTO_CHECK_INTERVAL) checkUpdate(false);
        }, 4000);
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', boot);
    } else {
        boot();
    }

    // 暴露给调试/外部调用
    window.crmAndroid = {
        version: APP_VERSION,
        checkUpdate: function () { checkUpdate(true); },
        // 手动重试安装（例如刚在系统设置里授权「安装未知应用」后）
        installLast: function () {
            var Cap = window.Capacitor;
            var P = Cap && Cap.Plugins && Cap.Plugins.ApkUpdater;
            if (P && typeof P.install === 'function') {
                P.install().catch(function (e) {
                    toast('无法安装：' + ((e && e.message) || e), 4000);
                });
            } else {
                toast('当前版本不支持自动安装，请到「下载」目录点开安装包', 4000);
            }
        },
        lastApkPath: function () { return lastApkPath; }
    };
})();
