// Target-owned emulation of how a ComfyUI frontend builds a node's context menu. It exists so unit
// tests can run an extension's real registration code against the host generations without a host.
// Three generations are modelled:
//   installLegacyHostNodeMenu    a host without the node-menu hook
//   installCurrentHostNodeMenu   frontends v1.59.11 to v1.61.11: prototype wrapper, warning accessor and
//                                legacy extraction
//   installVueHostNodeMenu       frontends v1.61.12 and later, which render the final menu in Vue: the
//                                prototype wrapper ("bundle", v1.61.12 to v1.61.22) and the class method
//                                with menu hooks ("current", v1.62.2 and later); see the end of this file
//
// The hook-and-accessor emulation is a port of three places in the pinned frontends (git objects of
// Comfy-Org/ComfyUI_frontend tags v1.59.11 and v1.61.8, identical for getNodeMenuOptions in both):
//   src/lib/litegraph/src/contextMenuCompat.ts    LegacyMenuCompat: install, registerWrapper,
//                                                  extractLegacyItems (the accessor that warns)
//   src/composables/useContextMenuTranslation.ts  the wrapper that appends hook items, then legacy items
//   src/scripts/app.ts                             collectNodeMenuItems over the `getNodeMenuItems` hook
// The startup pass is a port of a fourth place, the one that runs every extension's `setup`:
//   src/services/extensionService.ts                              (v1.59.11) invokeExtensionsAsync
//   src/platform/extensions/services/extensionService.ts          (v1.61.8)  invokeExtensionsAsync
//   src/scripts/app.ts                                            (v1.0.0, a host without the hook)
//                                                                  #invokeExtensionsAsync over extensions.map
// Nothing here imports or executes host code. If a pinned host changes one of those places, this
// port must be re-read against the new source, not adapted until a test passes.

/**
 * How every host generation runs `setup`: once, over the extensions registered when the pass starts.
 * The hooks are started in order without waiting for each other, and the pass ends when all of them
 * have ended. An extension registered while a hook is still running is not in that list, so the host
 * never calls its own `setup`; `registerExtension` itself only stores it.
 *
 * One deliberate difference: the hosts log a failing hook and carry on, while this lets the failure
 * reach the test that caused it.
 */
async function runSetupPass(extensions, runHook) {
    const pass = extensions.slice();
    await Promise.all(pass.map((extension) => (typeof extension.setup === "function" ? runHook(extension) : undefined)));
}

class LegacyMenuCompat {
    constructor(warn) {
        this.warn = warn;
        this.originalMethods = new Map();
        this.hasWarned = new Set();
        this.currentExtension = null;
        this.isExtracting = false;
        this.wrapperMethods = new Map();
        this.preWrapperMethods = new Map();
        this.wrapperInstalled = new Map();
        this.assignments = 0;
    }

    setCurrentExtension(name) {
        this.currentExtension = name;
    }

    registerWrapper(methodName, wrapperFn, preWrapperFn, prototype) {
        this.wrapperMethods.set(methodName, wrapperFn);
        this.preWrapperMethods.set(methodName, preWrapperFn);
        this.wrapperInstalled.set(methodName, !!prototype && prototype[methodName] === wrapperFn);
    }

    install(prototype, methodName) {
        const originalMethod = prototype[methodName];
        this.originalMethods.set(methodName, originalMethod);
        let currentImpl = originalMethod;
        Object.defineProperty(prototype, methodName, {
            configurable: true,
            get() {
                return currentImpl;
            },
            set: (newImpl) => {
                if (!newImpl) return;
                this.assignments += 1;
                const fnKey = `${methodName}:${newImpl.toString().slice(0, 100)}`;
                if (!this.hasWarned.has(fnKey) && this.currentExtension) {
                    this.hasWarned.add(fnKey);
                    this.warn(
                        `%c[DEPRECATED]%c Monkey-patching ${methodName} is deprecated. (Extension: "${this.currentExtension}")\n` +
                            "Please use the new context menu API instead.\n\n" +
                            "See: https://docs.comfy.org/custom-nodes/js/context-menu-migration",
                        "color: orange; font-weight: bold",
                        "color: inherit",
                    );
                }
                currentImpl = newImpl;
            },
        });
    }

    extractLegacyItems(methodName, context, ...args) {
        if (this.isExtracting) return [];
        const originalMethod = this.originalMethods.get(methodName);
        if (!originalMethod) return [];
        try {
            this.isExtracting = true;
            const originalItems = originalMethod.apply(context, args);
            if (!originalItems) return [];
            const currentMethod = context.constructor.prototype[methodName];
            if (!currentMethod || currentMethod === originalMethod) return [];
            const registeredWrapper = this.wrapperMethods.get(methodName);
            if (registeredWrapper && currentMethod === registeredWrapper) return [];
            const preWrapperMethod = this.preWrapperMethods.get(methodName);
            const wrapperWasInstalled = this.wrapperInstalled.get(methodName);
            const shouldSkipWrapper = preWrapperMethod && wrapperWasInstalled && currentMethod !== preWrapperMethod;
            const methodToCall = shouldSkipWrapper ? preWrapperMethod : currentMethod;
            const patchedItems = methodToCall.apply(context, args);
            if (!patchedItems) return [];
            const itemKey = (item) =>
                [item.content ?? "", item.title ?? "", item.className ?? "", item.property ?? "", item.type ?? ""].join("|");
            const isEntry = (item) => item !== null && typeof item === "object" && "content" in item;
            const originalKeys = new Set(originalItems.filter(isEntry).map(itemKey));
            return patchedItems.filter((item) => isEntry(item) && !originalKeys.has(itemKey(item)));
        } catch {
            return [];
        } finally {
            this.isExtracting = false;
        }
    }
}

const copyItems = (items) => items.map((item) => (item === null ? null : { ...item }));

/**
 * A host generation that has the node-menu hook: the accessor on the prototype, the wrapper that
 * merges hook items and legacy items, and `app.collectNodeMenuItems` (frontends v1.59.11 to v1.61.11).
 */
export function installCurrentHostNodeMenu({ app, canvasClass, baseItems, warn }) {
    const extensions = [];
    const compat = new LegacyMenuCompat(warn);

    canvasClass.prototype.getNodeMenuOptions = function getNodeMenuOptions() {
        return copyItems(baseItems);
    };
    compat.install(canvasClass.prototype, "getNodeMenuOptions");
    const nodeMenuFn = canvasClass.prototype.getNodeMenuOptions;
    const wrapper = function getNodeMenuOptionsWithExtensions(...args) {
        const res = nodeMenuFn.apply(this, args);
        for (const item of app.collectNodeMenuItems(args[0])) res.push(item);
        for (const item of compat.extractLegacyItems("getNodeMenuOptions", this, ...args)) res.push(item);
        return res;
    };
    canvasClass.prototype.getNodeMenuOptions = wrapper;
    compat.registerWrapper("getNodeMenuOptions", wrapper, nodeMenuFn, canvasClass.prototype);

    app.registerExtension = (extension) => {
        extensions.push(extension);
    };
    app.collectNodeMenuItems = (node) =>
        extensions.flatMap((extension) =>
            typeof extension.getNodeMenuItems === "function" ? extension.getNodeMenuItems(node) : [],
        );

    return {
        extensions,
        // The extension service marks an extension as current for the duration of its setup hook.
        async runSetup() {
            await runSetupPass(extensions, async (extension) => {
                compat.setCurrentExtension(extension.name);
                try {
                    return await extension.setup();
                } finally {
                    compat.setCurrentExtension(null);
                }
            });
        },
        menuFor(node) {
            return canvasClass.prototype.getNodeMenuOptions.call(new canvasClass(), node);
        },
        prototypeAssignmentsByExtensions() {
            // The wrapper installation above is the host's own assignment; only later ones count.
            return Math.max(0, compat.assignments - 1);
        },
    };
}

/** A host generation without the node-menu hook: a plain prototype method and no consumer. */
export function installLegacyHostNodeMenu({ app, canvasClass, baseItems }) {
    const extensions = [];
    canvasClass.prototype.getNodeMenuOptions = function getNodeMenuOptions() {
        return copyItems(baseItems);
    };
    app.registerExtension = (extension) => {
        extensions.push(extension);
    };
    return {
        extensions,
        async runSetup() {
            await runSetupPass(extensions, (extension) => extension.setup());
        },
        menuFor(node) {
            return canvasClass.prototype.getNodeMenuOptions.call(new canvasClass(), node);
        },
    };
}

// ---------------------------------------------------------------------------------------------------
// Frontends that render the final node menu in Vue (v1.61.12 and later)
//
// Ports of these places (Comfy-Org/ComfyUI_frontend):
//   src/composables/graph/nodeMenuBoundary.ts                          (tag v1.61.17)
//   src/renderer/extensions/graphContextMenu/nodeMenuBoundary.ts       (tag v1.62.3)
//                                                projectLegacyMenu, projectItem, runLegacyCallbacks
//   src/composables/useContextMenuTranslation.ts                       (tag v1.61.17) the wrapper that
//                                                appends hook items to getNodeMenuOptions
//   src/lib/litegraph/src/LGraphCanvas.ts and canvas/graphMenuHooks.ts (tag v1.62.3) getNodeMenuOptions as
//                                                a class method that appends the app's menu hook items
//   src/platform/extensions/services/extensionService.ts               invokeExtensions
//   src/scripts/app.ts                                                 collectNodeMenuItems
// Neither generation installs the warning accessor on getNodeMenuOptions (the accessor stays on
// getCanvasMenuOptions), so assigning getNodeMenuOptions replaces the host's method silently. The two
// generations differ only in how the hook items reach the array.
//
// Deliberate omissions: presentation metadata, filters, shape pickers and radio groups, which no
// extension item in this repository uses; and the extra arguments the host appends to a hook call.
// The same rule as above applies: when a pinned host changes one of these places, re-read the source.
// ---------------------------------------------------------------------------------------------------

const MARKUP_LABEL = /<[a-z][\s\S]*>/i;

function legacyLabel(item) {
    if (item.content && MARKUP_LABEL.test(item.content)) {
        return new DOMParser().parseFromString(item.content, "text/html").body.textContent;
    }
    return item.title ?? item.content ?? "";
}

function legacyPointerEvent(event) {
    if (event instanceof MouseEvent) return event;
    const row = document.activeElement?.getBoundingClientRect();
    return new MouseEvent("click", {
        bubbles: true,
        cancelable: true,
        clientX: row?.right ?? 0,
        clientY: row?.top ?? 0,
    });
}

function runExtensionCallback(call, reportCallbackError) {
    try {
        const result = call();
        if (result instanceof Promise) result.catch(reportCallbackError);
        return result;
    } catch (error) {
        reportCallbackError(error);
        return undefined;
    }
}

/**
 * Chosen item: the list callback and then the item callback, each applied to a detached element that
 * carries the item, with (item, menu options, event, undefined, extra). A `true` result keeps the menu
 * open; a throw or a rejection is reported and swallowed.
 */
function runLegacyCallbacks(item, menuOptions, { originalEvent }, reportCallbackError) {
    const receiver = Object.assign(document.createElement("div"), { value: item });
    const event = legacyPointerEvent(originalEvent);
    const calls = [];
    if (menuOptions.callback) {
        const { callback } = menuOptions;
        calls.push(() => Reflect.apply(callback, receiver, [item, menuOptions, event, undefined, menuOptions.node]));
    }
    if (typeof item === "object" && item.callback && !menuOptions.ignore_item_callbacks) {
        const { callback } = item;
        calls.push(() => Reflect.apply(callback, receiver, [item, menuOptions, event, undefined, menuOptions.extra]));
    }
    const keepOpen = calls.map((call) => runExtensionCallback(call, reportCallbackError)).some((result) => result === true);
    if (keepOpen) originalEvent.preventDefault();
}

/** Opening the menu projects the final array into Vue items; no callback runs here. */
function projectLegacyMenu(items, menuOptions, reportCallbackError) {
    return items.map((item) => projectItem(item, menuOptions, reportCallbackError));
}

function projectItem(item, menuOptions, reportCallbackError) {
    if (item === null) return { separator: true };
    const command = (event) => runLegacyCallbacks(item, menuOptions, event, reportCallbackError);
    if (typeof item === "string") return { label: item, command: menuOptions.callback ? command : undefined };
    const base = { label: legacyLabel(item), disabled: item.disabled, class: item.className };
    if (item.submenu) {
        return { ...base, items: projectLegacyMenu(item.submenu.options, item.submenu, reportCallbackError) };
    }
    return { ...base, command: item.callback || menuOptions.callback ? command : undefined };
}

/**
 * The host calls every extension's `getNodeMenuItems`, each inside its own try/catch, and flattens the
 * answers one level. A hook that answers something that is not an array puts that value into the menu.
 */
function invokeNodeMenuHooks(extensions, node, logError) {
    const results = [];
    for (const extension of extensions) {
        if (!("getNodeMenuItems" in extension)) continue;
        try {
            const hook = extension.getNodeMenuItems;
            if (typeof hook === "function") results.push(hook.call(extension, node));
        } catch (error) {
            logError(
                `Error calling extension '${extension.name}' method 'getNodeMenuItems'`,
                { error },
                { extension },
                { args: [node] },
            );
        }
    }
    return results.flat();
}

/**
 * A frontend that renders the final node menu in Vue.
 *
 * `generation` is "bundle" (the prototype wrapper of v1.61.12 to v1.61.22) or "current" (the class
 * method with menu hooks of v1.62.2 and later). `surround` puts host items before and after the
 * extension items, as the hook seam does when a core replacement or a repair applies; the default is none.
 * `logError` receives what the host writes to the console when a hook throws; `reportCallbackError` receives
 * what it reports when a chosen callback throws or rejects.
 */
export function installVueHostNodeMenu({
    app,
    canvasClass,
    baseItems,
    warn,
    generation,
    logError = () => {},
    reportCallbackError = () => {},
    surround = {},
}) {
    if (generation !== "bundle" && generation !== "current") {
        throw new Error(`unknown Vue node menu generation: ${generation}`);
    }
    const extensions = [];
    const compat = new LegacyMenuCompat(warn);
    const before = surround.before ?? [];
    const after = surround.after ?? [];
    const prototype = canvasClass.prototype;

    // Only the canvas menu method keeps the warning accessor in these generations.
    prototype.getCanvasMenuOptions = function getCanvasMenuOptions() {
        return [];
    };
    compat.install(prototype, "getCanvasMenuOptions");

    app.registerExtension = (extension) => {
        extensions.push(extension);
    };
    app.collectNodeMenuItems = (node) => invokeNodeMenuHooks(extensions, node, logError);

    let installed;
    if (generation === "bundle") {
        const hostMethod = function getNodeMenuOptions() {
            return [...copyItems(baseItems), ...before];
        };
        prototype.getNodeMenuOptions = hostMethod;
        installed = function getNodeMenuOptionsWithExtensions(...args) {
            const result = hostMethod.apply(this, args);
            for (const item of app.collectNodeMenuItems(args[0])) result.push(item);
            result.push(...after);
            return result;
        };
    } else {
        installed = function getNodeMenuOptions(node) {
            return [...copyItems(baseItems), ...before, ...app.collectNodeMenuItems(node), ...after];
        };
    }
    prototype.getNodeMenuOptions = installed;

    const menuFor = (node) => prototype.getNodeMenuOptions.call(new canvasClass(), node);

    return {
        extensions,
        // The extension service marks an extension as current for the duration of its setup hook.
        async runSetup() {
            await runSetupPass(extensions, async (extension) => {
                compat.setCurrentExtension(extension.name);
                try {
                    return await extension.setup();
                } finally {
                    compat.setCurrentExtension(null);
                }
            });
        },
        /** The final array the host builds for a node, before it is projected. */
        menuFor,
        /** What the Vue menu shows for a node: separators and items, with no callback run. */
        projectFor(node) {
            return projectLegacyMenu(menuFor(node), { extra: node }, reportCallbackError);
        },
        /** Chooses a projected item as a click would; `keptOpen` is true when the callback asked for it. */
        choose(projected, originalEvent = new MouseEvent("click", { bubbles: true, cancelable: true })) {
            if (typeof projected.command !== "function") throw new Error("the projected item has no command");
            projected.command({ originalEvent, item: projected });
            return { keptOpen: originalEvent.defaultPrevented };
        },
        /** 1 once an extension has replaced the host's node menu method, otherwise 0. */
        prototypeAssignmentsByExtensions() {
            return prototype.getNodeMenuOptions === installed ? 0 : 1;
        },
    };
}
