import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import {
    BUNDLED_SUBJECT,
    FRONTEND_FALLBACK_LOG_MARKER,
    GRAPH_PATCH_REPORT_MARKER,
    OPENCLAW_EXTENSION_NAMES,
    OPENCLAW_NODE_MENU_ENTRIES,
    STANDALONE_RELEASE_SUBJECT,
    SubjectError,
    assertSubjectRunnable,
    buildHostArgs,
    detectSubjectMismatch,
    evaluateAnnotatedTempResult,
    evaluateHostWidthOwnership,
    evaluateNodeMenuEntries,
    evaluatePromotedWidget,
    evaluateSidebarGeometry,
    evaluateWorkflowBinding,
    evidenceUpdateIsAllowed,
    findOpenClawExtensionWarnings,
    classifyFailedRequests,
    isContentlessSubresourceEcho,
    isHostOwnedConsoleMessage,
    partitionBrowserErrors,
    parseHostBindOrigin,
    parseHostWebRoot,
    removeDeclaredMessages,
    resolveSubject,
} from "../../../tests/real_host/helpers/real_host_subjects.js";

const REPO_ROOT = path.resolve(__dirname, "..", "..", "..");
const POLICY = JSON.parse(
    readFileSync(path.join(REPO_ROOT, "tests", "real_host_smoke_policy.json"), "utf-8"),
);

describe("real host frontend subjects", () => {
    it("resolves the two pinned subjects and rejects anything else", () => {
        expect(resolveSubject(POLICY, BUNDLED_SUBJECT).frontend_version).toBe("1.59.11");
        expect(resolveSubject(POLICY, STANDALONE_RELEASE_SUBJECT).frontend_version).toBe("1.61.8");
        expect(() => resolveSubject(POLICY, "nightly")).toThrow(SubjectError);
    });

    it("carries a pinned, well-formed release digest in the tracked policy", () => {
        const subject = resolveSubject(POLICY, STANDALONE_RELEASE_SUBJECT);

        expect(subject.release_asset_sha256).toMatch(/^[0-9a-f]{64}$/);
        expect(() => assertSubjectRunnable(subject)).not.toThrow();
    });

    it("still refuses a release subject whose digest is missing", () => {
        // The pin can be removed and a later subject may arrive without one, so
        // the refusal stays covered independently of today's policy value.
        const subject = resolveSubject(POLICY, STANDALONE_RELEASE_SUBJECT);

        expect(() => assertSubjectRunnable({ ...subject, release_asset_sha256: null })).toThrow(
            /no pinned sha256/,
        );
    });

    it("accepts the release subject once a real digest is pinned, and only then", () => {
        const base = resolveSubject(POLICY, STANDALONE_RELEASE_SUBJECT);

        expect(() =>
            assertSubjectRunnable({ ...base, release_asset_sha256: "a".repeat(64) }),
        ).not.toThrow();
        for (const bad of ["", "not-a-digest", "A".repeat(64), "a".repeat(63)]) {
            expect(() => assertSubjectRunnable({ ...base, release_asset_sha256: bad })).toThrow(
                SubjectError,
            );
        }
    });

    it("never gates the bundled subject on a release digest it does not have", () => {
        expect(() => assertSubjectRunnable(resolveSubject(POLICY, BUNDLED_SUBJECT))).not.toThrow();
    });
});

describe("real host startup arguments", () => {
    it("binds loopback and cpu explicitly and requests the release only for that subject", () => {
        const bundled = buildHostArgs(POLICY, resolveSubject(POLICY, BUNDLED_SUBJECT), {
            port: 18188,
        });
        const release = buildHostArgs(POLICY, resolveSubject(POLICY, STANDALONE_RELEASE_SUBJECT), {
            port: 18189,
        });

        expect(bundled).toEqual([
            "--cpu",
            "--disable-auto-launch",
            "--port",
            "18188",
        ]);
        // No --listen. It would only restate the host's own default bind, but the
        // exposure heuristic reads the flag rather than its value, so passing it
        // forces an admin token the browser cannot present and every admin-class
        // route answers 403. See the HOTSPOT note on buildHostArgs.
        expect(bundled).not.toContain("--listen");
        expect(bundled).not.toContain("--front-end-version");
        expect(release.slice(-2)).toEqual([
            "--front-end-version",
            "Comfy-Org/ComfyUI_frontend@v1.61.8",
        ]);
    });

    it("rejects arguments that would widen exposure or bypass version resolution", () => {
        const subject = resolveSubject(POLICY, BUNDLED_SUBJECT);

        for (const arg of ["--enable-cors-header", "--tls-keyfile", "--front-end-root"]) {
            expect(() => buildHostArgs(POLICY, subject, { port: 18188, extraArgs: [arg] })).toThrow(
                /forbidden/,
            );
        }
        for (const arg of ["--listen", "--port"]) {
            expect(() => buildHostArgs(POLICY, subject, { port: 18188, extraArgs: [arg] })).toThrow(
                /controlled by the lane/,
            );
        }
    });

    it("rejects a non-loopback bind host and a privileged or invalid port", () => {
        const subject = resolveSubject(POLICY, BUNDLED_SUBJECT);
        const exposed = { ...POLICY, runtime: { ...POLICY.runtime, bind_host: "0.0.0.0" } };

        expect(() => buildHostArgs(exposed, subject, { port: 18188 })).toThrow(/not a loopback/);
        for (const port of [80, 0, -1, 70000, 8188.5, "8188"]) {
            expect(() => buildHostArgs(POLICY, subject, { port })).toThrow(SubjectError);
        }
    });
});

describe("real host subject identity", () => {
    const release = () => ({
        ...JSON.parse(JSON.stringify(POLICY.subjects.standalone_release)),
    });

    it("passes only when every identity signal agrees", () => {
        expect(
            detectSubjectMismatch({
                subject: release(),
                reportedFrontendVersion: "1.61.8",
                hostLogText: "Using existing copy of specific frontend version tag",
                resolvedWebRoot: "/tmp/comfy/web_custom_versions/Comfy-Org_ComfyUI_frontend/1.61.8",
            }),
        ).toEqual([]);
    });

    it("fails the release subject when the host silently served the bundled frontend", () => {
        const failures = detectSubjectMismatch({
            subject: release(),
            reportedFrontendVersion: "1.59.11",
            hostLogText: `Failed to initialize frontend: timeout\n${FRONTEND_FALLBACK_LOG_MARKER}`,
            resolvedWebRoot: "/tmp/comfy/comfyui_frontend_package/static",
        });

        expect(failures).toHaveLength(3);
        expect(failures.join("\n")).toMatch(/browser reported frontend 1\.59\.11/);
        expect(failures.join("\n")).toMatch(/fell back to its bundled frontend/);
        expect(failures.join("\n")).toMatch(/expected one ending in/);
    });

    it("still fails when only one signal trips, which is the case that matters", () => {
        const goodRoot = "/tmp/comfy/web_custom_versions/Comfy-Org_ComfyUI_frontend/1.61.8";

        expect(
            detectSubjectMismatch({
                subject: release(),
                reportedFrontendVersion: "1.61.8",
                hostLogText: FRONTEND_FALLBACK_LOG_MARKER,
                resolvedWebRoot: goodRoot,
            }),
        ).toEqual([`host fell back to its bundled frontend instead of serving 1.61.8`]);

        expect(
            detectSubjectMismatch({
                subject: release(),
                reportedFrontendVersion: "1.61.8",
                hostLogText: "",
                resolvedWebRoot: "/tmp/comfy/web_custom_versions/Comfy-Org_ComfyUI_frontend/1.54.2",
            }),
        ).toHaveLength(1);
    });

    it("accepts a windows web root and reports a missing version as a mismatch", () => {
        expect(
            detectSubjectMismatch({
                subject: release(),
                reportedFrontendVersion: "1.61.8",
                hostLogText: "",
                resolvedWebRoot: "C:\\r\\web_custom_versions\\Comfy-Org_ComfyUI_frontend\\1.61.8",
            }),
        ).toEqual([]);

        expect(
            detectSubjectMismatch({
                subject: release(),
                reportedFrontendVersion: null,
                hostLogText: "",
                resolvedWebRoot: "/tmp/comfy/web_custom_versions/Comfy-Org_ComfyUI_frontend/1.61.8",
            }),
        ).toEqual(["browser reported frontend (none), expected 1.61.8"]);
    });

    it("does not apply release-only checks to the bundled subject", () => {
        expect(
            detectSubjectMismatch({
                subject: POLICY.subjects.bundled,
                reportedFrontendVersion: "1.59.11",
                hostLogText: FRONTEND_FALLBACK_LOG_MARKER,
                resolvedWebRoot: null,
            }),
        ).toEqual([]);
    });
});

describe("real host bind observation", () => {
    // This replaced an argv assertion that `--listen 127.0.0.1` was passed. That
    // proved what the lane asked for; this proves what the host did, and it is the
    // only one of the two that could catch a pinned core whose default bind moved.
    const REAL = [
        "[INFO] Starting server",
        "",
        "[INFO] To see the GUI go to: http://127.0.0.1:18188",
    ].join("\n");

    it("reads the origin the host actually reported", () => {
        expect(parseHostBindOrigin(REAL)).toBe("127.0.0.1");
        expect(POLICY.runtime.allowed_bind_hosts).toContain(parseHostBindOrigin(REAL));
    });

    it("reports a non-loopback bind rather than normalising it away", () => {
        const wide = "[INFO] To see the GUI go to: http://0.0.0.0:18188";

        expect(parseHostBindOrigin(wide)).toBe("0.0.0.0");
        expect(parseHostBindOrigin(wide)).not.toBe(POLICY.runtime.bind_host);
    });

    it("takes the last report and tolerates carriage returns", () => {
        const log =
            "To see the GUI go to: http://127.0.0.2:1\r\nTo see the GUI go to: http://127.0.0.1:2\r\n";

        expect(parseHostBindOrigin(log)).toBe("127.0.0.1");
    });

    it("returns null when the host never reported one, so the caller must fail", () => {
        for (const log of [
            "",
            "nothing here",
            "To see the GUI go to:   ",
            "To see the GUI go to: not-a-url",
            null,
            undefined,
        ]) {
            expect(parseHostBindOrigin(log)).toBeNull();
        }
    });
});

describe("real host web root observation", () => {
    it("reads the web root the host actually reported", () => {
        const log = [
            "[Prompt Server] some earlier line",
            "[Prompt Server] web root: /tmp/c/web_custom_versions/Comfy-Org_ComfyUI_frontend/1.61.8",
            "later noise",
        ].join("\n");

        expect(parseHostWebRoot(log)).toBe(
            "/tmp/c/web_custom_versions/Comfy-Org_ComfyUI_frontend/1.61.8",
        );
    });

    it("takes the last report and tolerates carriage returns", () => {
        const log = "[Prompt Server] web root: /first\r\n[Prompt Server] web root: /second\r\n";

        expect(parseHostWebRoot(log)).toBe("/second");
    });

    it("returns null when the host never reported one", () => {
        for (const log of ["", "nothing here", "[Prompt Server] web root:   ", null, undefined]) {
            expect(parseHostWebRoot(log)).toBeNull();
        }
    });

    it("treats an unreported web root as a failure, never as a pass", () => {
        const release = JSON.parse(JSON.stringify(POLICY.subjects.standalone_release));
        const failures = detectSubjectMismatch({
            subject: release,
            reportedFrontendVersion: "1.61.8",
            hostLogText: "",
            resolvedWebRoot: parseHostWebRoot(""),
        });

        expect(failures).toEqual([
            "host never reported the web root it resolved, so the served frontend is unverified",
        ]);
    });
});

describe("real host sidebar geometry", () => {
    const floor = POLICY.geometry.sidebar_min_width_px;
    const box = (left, width) => ({ left, width, right: left + width });

    it("accepts the floor and accepts a wider host width without reducing it", () => {
        for (const width of [floor, floor + 240]) {
            expect(
                evaluateSidebarGeometry(
                    {
                        panel: box(0, width),
                        content: box(0, width),
                        mount: box(0, width),
                        rightmostControl: box(width - 80, 72),
                    },
                    floor,
                ),
            ).toEqual([]);
        }
    });

    it("applies an explicit native rounding tolerance without relaxing legacy floors", () => {
        const nativeFloor = POLICY.geometry.native_sidebar_min_width_px;
        expect(nativeFloor).toBe(312);
        const geometry = {
            panel: box(0, 311.859375), content: box(0, 311.859375),
            mount: box(0, 311.859375), rightmostControl: box(0, 300),
        };
        expect(evaluateSidebarGeometry(geometry, nativeFloor, 2)).toEqual([]);
        expect(evaluateSidebarGeometry(geometry, nativeFloor)).toHaveLength(3);
        expect(evaluateSidebarGeometry({ ...geometry, panel: box(0, 309) }, nativeFloor, 2)).toHaveLength(1);
    });

    it("fails each element that falls below the floor", () => {
        const failures = evaluateSidebarGeometry(
            {
                panel: box(0, floor - 1),
                content: box(0, 320),
                mount: box(0, floor),
                rightmostControl: box(0, 40),
            },
            floor,
        );

        expect(failures).toHaveLength(2);
        expect(failures[0]).toMatch(new RegExp(`panel measured ${floor - 1}px`));
        expect(failures[1]).toMatch(/content measured 320px/);
    });

    it("fails a control that overflows the measured boundary", () => {
        const failures = evaluateSidebarGeometry(
            {
                panel: box(0, floor),
                content: box(0, floor),
                mount: box(0, floor),
                rightmostControl: box(floor - 20, 60),
            },
            floor,
        );

        expect(failures).toEqual([
            `rightmost control ends at ${floor + 40}px, past the ${floor}px sidebar boundary`,
        ]);
    });

    it("treats unmeasurable geometry as failure rather than success", () => {
        expect(evaluateSidebarGeometry({}, floor)).toEqual([
            "sidebar panel geometry was not measurable",
            "sidebar content geometry was not measurable",
            "sidebar mount geometry was not measurable",
            "rightmost OpenClaw control was not measurable",
        ]);
        expect(evaluateSidebarGeometry(null, floor)).toHaveLength(4);
    });
});

describe("real host sidebar width ownership", () => {
    const floor = POLICY.geometry.sidebar_min_width_px;
    // Shapes measured on a 1280px viewport: the host opens narrow, OpenClaw floors
    // it, the user drags the gutter 120px wider, then switches tabs.
    const kept = () => ({
        dragDeltaPx: 120,
        hostOnly: { width: 312, inlineMinWidth: "", inlineFlexBasis: "calc(20% - 4px)" },
        mounted: { width: floor },
        dragged: { width: floor + 120, inlineFlexBasis: "calc(53.1% - 4px)" },
        released: {
            width: floor + 120,
            inlineMinWidth: "",
            inlineFlexBasis: "calc(53.1% - 4px)",
            peerMounted: true,
            openclawRootRemoved: true,
        },
    });

    it("accepts a host width kept through the tab switch with the floor released", () => {
        expect(evaluateHostWidthOwnership(kept(), floor)).toEqual([]);
    });

    it("tolerates sub-pixel rounding between the dragged and released widths", () => {
        const evidence = kept();
        evidence.released.width = evidence.dragged.width - 1.5;
        expect(evaluateHostWidthOwnership(evidence, floor)).toEqual([]);
    });

    it("fails the snap-back a captured-value release produces", () => {
        const evidence = kept();
        evidence.released.width = 312;
        evidence.released.inlineFlexBasis = "calc(20% - 4px)";

        expect(evaluateHostWidthOwnership(evidence, floor)).toEqual([
            `the width the host wrote while OpenClaw was mounted was not kept after the tab switch: dragged to ${floor + 120}px, released at 312px`,
            'the host flex-basis changed when OpenClaw released the panel: "calc(53.1% - 4px)" -> "calc(20% - 4px)"',
        ]);
    });

    it("fails a floor that outlives OpenClaw", () => {
        const evidence = kept();
        evidence.released.inlineMinWidth = `${floor}px`;

        expect(evaluateHostWidthOwnership(evidence, floor)).toEqual([
            `OpenClaw left min-width "${floor}px" on the panel after release; the host had ""`,
        ]);
    });

    it("keeps real drag and release requirements in native mode with fractional rounding", () => {
        const evidence = kept();
        evidence.mounted.width = 311.859375;
        evidence.dragged.width = 431.71875;
        evidence.released.width = 431.71875;
        expect(evaluateHostWidthOwnership(evidence, 312, 2)).toEqual([]);
        expect(evaluateHostWidthOwnership(evidence, 312)).toHaveLength(1);
        evidence.dragged.width = evidence.mounted.width;
        expect(evaluateHostWidthOwnership(evidence, 312, 2)[0]).toContain("did not widen");
    });

    it("fails a mounted width below the floor", () => {
        const evidence = kept();
        evidence.mounted.width = floor - 1;

        expect(evaluateHostWidthOwnership(evidence, floor)).toEqual([
            `sidebar measured ${floor - 1}px while OpenClaw was mounted, below the ${floor}px floor`,
        ]);
    });

    it("refuses to pass when the drag never widened the panel", () => {
        const evidence = kept();
        evidence.dragged.width = floor + 2;
        evidence.released.width = floor + 2;

        expect(evaluateHostWidthOwnership(evidence, floor)).toEqual([
            `the host gutter drag did not widen the sidebar (${floor}px -> ${floor + 2}px), so host width ownership was not exercised`,
        ]);
    });

    it("fails a switch that did not hand the panel over", () => {
        const evidence = kept();
        evidence.released.openclawRootRemoved = false;

        expect(evaluateHostWidthOwnership(evidence, floor)).toEqual([
            "the tab switch did not hand the sidebar panel to the other tab",
        ]);
    });

    it("treats missing measurements as failure rather than success", () => {
        expect(evaluateHostWidthOwnership({}, floor)).toEqual([
            "sidebar width was not measurable at the hostOnly stage",
            "sidebar width was not measurable at the mounted stage",
            "sidebar width was not measurable at the dragged stage",
            "sidebar width was not measurable at the released stage",
        ]);
        expect(evaluateHostWidthOwnership(null, floor)).toHaveLength(4);
    });
});

describe("real host promoted widget", () => {
    const bound = () => ({
        hostNodeId: "14",
        innerNodeId: "7",
        connectedNodeId: "7",
        widgetName: "width",
        connectedInputName: "width",
        hostInputWidgetId: "root/14/width",
        projectedWidgetId: "root/14/width",
        productEditWidgetId: "root/14/width",
        bindingConnected: true,
        editedValue: 513,
        promotedValue: 513,
        promptValue: 513,
    });

    it("accepts only a host-linked projection with product edit and effective prompt readback", () => {
        expect(evaluatePromotedWidget(bound())).toEqual([]);
    });

    it("rejects an ordinary widget and fabricated source fields", () => {
        expect(evaluatePromotedWidget(null)).toEqual([
            "no promoted widget was read back from the host",
        ]);
        expect(evaluatePromotedWidget({ name: "width", value: 513 })).not.toEqual([]);
        expect(evaluatePromotedWidget({ sourceNodeId: "14", sourceWidgetName: "width", value: 513 })).not.toEqual([]);
    });

    it("rejects missing or disconnected inner binding and mismatched host IDs", () => {
        for (const evidence of [
            { ...bound(), bindingConnected: false },
            { ...bound(), innerNodeId: "" },
            { ...bound(), connectedNodeId: "8" },
            { ...bound(), connectedInputName: "height" },
            { ...bound(), hostInputWidgetId: null },
            { ...bound(), projectedWidgetId: "another-widget" },
            { ...bound(), productEditWidgetId: "another-widget" },
        ]) {
            expect(evaluatePromotedWidget(evidence)).not.toEqual([]);
        }
    });

    it("rejects an edit that does not reach the projected value and inner prompt input", () => {
        for (const evidence of [
            { ...bound(), promotedValue: 512 },
            { ...bound(), promptValue: 512 },
            { ...bound(), promptValue: undefined },
            { ...bound(), editedValue: undefined },
        ]) {
            expect(evaluatePromotedWidget(evidence)).not.toEqual([]);
        }
    });
});

describe("real host annotated temp result", () => {
    it("accepts a visible result whose view link requests the temp directory", () => {
        expect(
            evaluateAnnotatedTempResult({
                viewUrl: "/api/view?filename=scene.glb&type=temp&subfolder=",
                visible: true,
            }),
        ).toEqual([]);
    });

    it("rejects a result served from the output directory or hidden from the monitor", () => {
        expect(
            evaluateAnnotatedTempResult({
                viewUrl: "/api/view?filename=scene.glb&type=output",
                visible: true,
            }),
        ).toEqual(["annotated temp result requested type=output, expected temp"]);
        expect(
            evaluateAnnotatedTempResult({ viewUrl: "/api/view?filename=scene.glb", visible: false }),
        ).toHaveLength(2);
        expect(evaluateAnnotatedTempResult({ viewUrl: "" })).toEqual([
            "annotated temp result produced no view link",
        ]);
    });
});

describe("real host node context menu", () => {
    const rendered = () => [
        "Properties Panel",
        "🔍 OpenClaw: Inspect",
        "💉 OpenClaw: Doctor",
        "⏳ OpenClaw: Queue Status",
        "⚖️ OpenClaw: Compare...",
        "⚙️ OpenClaw: Settings",
        "Remove",
    ];

    it("accepts a menu that lists every OpenClaw entry once, whatever emoji prefixes it", () => {
        expect(evaluateNodeMenuEntries(rendered())).toEqual([]);
        expect(evaluateNodeMenuEntries(rendered().map((label) => label.replace(/^\S+ (?=OpenClaw)/, "")))).toEqual([]);
    });

    it("names each missing entry", () => {
        for (const entry of OPENCLAW_NODE_MENU_ENTRIES) {
            const labels = rendered().filter((label) => !label.includes(entry));
            expect(evaluateNodeMenuEntries(labels)).toEqual([
                `the host node context menu has no "${entry}" entry`,
            ]);
        }
    });

    it("rejects an entry the host lists twice", () => {
        expect(evaluateNodeMenuEntries([...rendered(), "⚙️ OpenClaw: Settings"])).toEqual([
            'the host node context menu lists "OpenClaw: Settings" 2 times',
        ]);
    });

    it("does not accept a lookalike label as the entry", () => {
        const labels = rendered().map((label) => label.replace("OpenClaw: Doctor", "OpenClaw: Doctor (legacy)"));
        expect(evaluateNodeMenuEntries(labels)).toEqual(['the host node context menu has no "OpenClaw: Doctor" entry']);
    });

    it("rejects a menu that rendered nothing", () => {
        for (const labels of [[], null, undefined, "OpenClaw: Inspect"]) {
            expect(evaluateNodeMenuEntries(labels)).toEqual(["the host rendered no node context menu entries"]);
        }
    });
});

describe("real host extension warnings", () => {
    const deprecation = (name) =>
        `[DEPRECATED] Monkey-patching getNodeMenuOptions is deprecated. (Extension: "${name}")`;

    it("names the extensions the product registers", () => {
        expect(OPENCLAW_EXTENSION_NAMES).toEqual(["ComfyUI-OpenClaw", "OpenClaw.ContextToolbox"]);
    });

    it("keeps a warning that names an OpenClaw extension", () => {
        for (const name of OPENCLAW_EXTENSION_NAMES) {
            expect(findOpenClawExtensionWarnings([deprecation(name)])).toEqual([deprecation(name)]);
        }
    });

    it("keeps the graph-patch report even when the text does not name the extension", () => {
        const report = `[reportError] ${GRAPH_PATCH_REPORT_MARKER} Error: an extension patches app.graph`;
        expect(findOpenClawExtensionWarnings([report])).toEqual([report]);
    });

    it("lets through warnings that name no OpenClaw extension", () => {
        const others = [
            deprecation("Comfy.SomeOtherPack"),
            "Failed to load resource: the server responded with a status of 404",
            "OpenClaw smoke peer mounted",
        ];
        expect(findOpenClawExtensionWarnings(others)).toEqual([]);
    });

    it("reports nothing for an empty or missing list", () => {
        expect(findOpenClawExtensionWarnings([])).toEqual([]);
        expect(findOpenClawExtensionWarnings(undefined)).toEqual([]);
    });

    it("keeps only the offending messages and their order", () => {
        const messages = ["noise", deprecation("OpenClaw.ContextToolbox"), "more noise", deprecation("ComfyUI-OpenClaw")];
        expect(findOpenClawExtensionWarnings(messages)).toEqual([messages[1], messages[3]]);
    });
});

describe("console errors a check provokes on purpose", () => {
    const refused = "[OpenClaw] Parameter Lab queue failed JSHandle@object";

    it("removes one occurrence per declaration", () => {
        expect(removeDeclaredMessages([refused], ["[OpenClaw] Parameter Lab queue failed"])).toEqual([]);
    });

    it("leaves a second occurrence that was never declared", () => {
        expect(removeDeclaredMessages([refused, refused], ["[OpenClaw] Parameter Lab queue failed"])).toEqual([refused]);
    });

    it("matches the start of the message only", () => {
        const unrelated = "TypeError: [OpenClaw] Parameter Lab queue failed";
        expect(removeDeclaredMessages([unrelated], ["[OpenClaw] Parameter Lab queue failed"])).toEqual([unrelated]);
    });

    it("keeps every other message and leaves the input untouched", () => {
        const input = ["boom", refused, "bang"];
        expect(removeDeclaredMessages(input, ["[OpenClaw] Parameter Lab queue failed"])).toEqual(["boom", "bang"]);
        expect(input).toHaveLength(3);
    });

    it("tolerates a missing list or declaration", () => {
        expect(removeDeclaredMessages(undefined, undefined)).toEqual([]);
        expect(removeDeclaredMessages([refused], undefined)).toEqual([refused]);
    });
});

describe("real host Parameter Lab workflow binding", () => {
    const refusal = "The workflow changed. Return to the original workflow or rebuild the plan.";
    const honoured = () => ({
        firstPath: "workflows/OpenClaw binding A.json",
        secondPath: "workflows/OpenClaw binding B.json",
        firstValue: 512,
        secondValue: 640,
        plannedValue: 704,
        planRuns: 1,
        separated: {
            activePath: "workflows/OpenClaw binding B.json",
            replayMessage: refusal,
            replayConfirmations: 0,
            valueAfterReplay: 640,
            runMessage: refusal,
            runStatus: "Workflow changed",
            valueAfterRun: 640,
        },
        returned: {
            activePath: "workflows/OpenClaw binding A.json",
            valueBeforeReplay: 512,
            replayMessage: "Values applied to nodes.",
            valueAfterReplay: 704,
        },
        revisited: { activePath: "workflows/OpenClaw binding B.json", value: 640 },
        queuedPrompts: 0,
    });
    const withChange = (change) => {
        const evidence = honoured();
        change(evidence);
        return evidence;
    };

    it("accepts a plan that is refused elsewhere and applied only where it was built", () => {
        expect(evaluateWorkflowBinding(honoured())).toEqual([]);
    });

    it("rejects evidence that was not read", () => {
        for (const evidence of [null, undefined, "evidence"]) {
            expect(evaluateWorkflowBinding(evidence)).toEqual(["no workflow binding evidence was read from the host"]);
        }
    });

    it("rejects a replay or a run that writes into the other workflow", () => {
        expect(evaluateWorkflowBinding(withChange((e) => { e.separated.valueAfterReplay = 704; }))).toEqual([
            "replay wrote into the other workflow: 704, expected 640",
        ]);
        expect(evaluateWorkflowBinding(withChange((e) => { e.separated.valueAfterRun = 704; }))).toEqual([
            "a run wrote into the other workflow: 704, expected 640",
        ]);
    });

    it("rejects a refusal that is not visible or that asked for confirmation first", () => {
        expect(evaluateWorkflowBinding(withChange((e) => { e.separated.replayMessage = ""; }))).toHaveLength(1);
        expect(evaluateWorkflowBinding(withChange((e) => { e.separated.runMessage = "Experiment started"; }))).toHaveLength(1);
        expect(evaluateWorkflowBinding(withChange((e) => { e.separated.runStatus = "Queue Failed"; }))).toHaveLength(1);
        expect(evaluateWorkflowBinding(withChange((e) => { e.separated.replayConfirmations = 1; }))).toHaveLength(1);
    });

    it("rejects any queued prompt", () => {
        expect(evaluateWorkflowBinding(withChange((e) => { e.queuedPrompts = 2; }))).toEqual([
            "2 prompt(s) were queued; a refused run must queue none",
        ]);
        expect(evaluateWorkflowBinding(withChange((e) => { delete e.queuedPrompts; }))).toHaveLength(1);
    });

    it("rejects a replay that does not apply after returning, or that reaches the second workflow", () => {
        expect(evaluateWorkflowBinding(withChange((e) => { e.returned.replayMessage = refusal; }))).toHaveLength(1);
        expect(evaluateWorkflowBinding(withChange((e) => { e.returned.valueAfterReplay = 512; }))).toHaveLength(1);
        expect(evaluateWorkflowBinding(withChange((e) => { e.returned.valueBeforeReplay = 704; }))).toHaveLength(1);
        expect(evaluateWorkflowBinding(withChange((e) => { e.revisited.value = 704; }))).toEqual([
            "the replay reached the second workflow: 704, expected 640",
        ]);
    });

    it("rejects a switch that did not happen", () => {
        expect(evaluateWorkflowBinding(withChange((e) => { e.separated.activePath = e.firstPath; }))).toHaveLength(1);
        expect(evaluateWorkflowBinding(withChange((e) => { e.returned.activePath = e.secondPath; }))).toHaveLength(1);
        expect(evaluateWorkflowBinding(withChange((e) => { e.revisited.activePath = e.firstPath; }))).toHaveLength(1);
        expect(evaluateWorkflowBinding(withChange((e) => { e.secondPath = e.firstPath; }))).not.toEqual([]);
    });

    it("rejects a fixture whose values could not show a write", () => {
        // Every dependent reading is kept consistent, so the distinct-values check is the only one that can fire.
        const sameAsFirst = withChange((e) => {
            e.secondValue = e.firstValue;
            e.separated.valueAfterReplay = e.firstValue;
            e.separated.valueAfterRun = e.firstValue;
            e.revisited.value = e.firstValue;
        });
        expect(evaluateWorkflowBinding(sameAsFirst)).toEqual([
            "the fixture values must be three different numbers, got [512,512,704]",
        ]);
        const notANumber = withChange((e) => {
            e.plannedValue = "704";
            e.returned.valueAfterReplay = "704";
        });
        expect(evaluateWorkflowBinding(notANumber)).toEqual([
            'the fixture values must be three different numbers, got [512,640,"704"]',
        ]);
        expect(evaluateWorkflowBinding(withChange((e) => { e.planRuns = 0; }))).toEqual([
            "no plan was built from the first workflow",
        ]);
    });
});

describe("real host evidence gating", () => {
    it("allows a validated refresh only with both identifiers", () => {
        expect(
            evidenceUpdateIsAllowed(POLICY, {
                state: "validated",
                runId: "real-host-smoke-1234567890",
                evidenceId: "real-host-smoke-20260906",
            }).allowed,
        ).toBe(true);

        expect(
            evidenceUpdateIsAllowed(POLICY, {
                state: "validated",
                runId: "",
                evidenceId: "real-host-smoke-20260906",
            }).failures,
        ).toEqual(["evidence state validated requires a run identifier"]);
    });

    it("refuses a pending state that names a run, which is how a fabricated run would enter", () => {
        const result = evidenceUpdateIsAllowed(POLICY, {
            state: "pending",
            runId: "real-host-smoke-1234567890",
            evidenceId: "real-host-smoke-20260906",
        });

        expect(result.allowed).toBe(false);
        expect(result.failures).toEqual([
            "evidence state pending must not name a run identifier",
            "evidence state pending must not name an evidence identifier",
        ]);
    });

    it("accepts the state the repository currently ships", () => {
        expect(
            evidenceUpdateIsAllowed(POLICY, {
                state: POLICY.evidence.current_state,
                runId: POLICY.evidence.run_id,
                evidenceId: POLICY.evidence.evidence_id,
            }).allowed,
        ).toBe(true);
        // The paired campaign on the refreshed subjects ran: validated, with its identifiers.
        expect(POLICY.evidence.current_state).toBe("validated");
        expect(POLICY.evidence.run_id).toBe("host-pair-20261124-isolated-01");
        expect(POLICY.evidence.evidence_id).toBe("host-evidence-20261124-isolated-01");
    });
});

describe("browser error attribution", () => {
    const BASE = "/extensions/ComfyUI-OpenClaw";
    const PEER = "/extensions/openclaw-smoke-peer";

    it("refuses to guess the extension base", () => {
        expect(() => partitionBrowserErrors(["anything"], {})).toThrow(SubjectError);
    });

    it("keeps this product's own errors on the failing side", () => {
        const { ours, foreign } = partitionBrowserErrors(
            [
                `Failed to fetch dynamically imported module: http://h${BASE}/openclaw_ui.js`,
                "TypeError: openclaw sidebar mount is undefined",
            ],
            { extensionBase: BASE, peerBase: PEER },
        );

        expect(ours).toHaveLength(2);
        expect(foreign).toEqual([]);
    });

    it("sets other node packs aside instead of failing on them", () => {
        const { ours, foreign } = partitionBrowserErrors(
            [
                "Failed to fetch: http://h/extensions/ComfyUI-Impact-Pack/impact-sam-editor.js",
                "Failed to fetch: http://h/extensions/comfyui-rookieui/tests/helpers/x.js",
            ],
            { extensionBase: BASE, peerBase: PEER },
        );

        expect(ours).toEqual([]);
        expect(foreign).toHaveLength(2);
    });

    it("treats the peer fixture as part of this lane, not a stranger", () => {
        const { ours, foreign } = partitionBrowserErrors(
            [`Failed to fetch: http://h${PEER}/peer_sidebar_tab.js`],
            { extensionBase: BASE, peerBase: PEER },
        );

        expect(ours).toHaveLength(1);
        expect(foreign).toEqual([]);
    });

    it("keeps an unattributable error on the failing side", () => {
        // A bare error naming no extension could be the product's own. Discarding
        // it would be how a real regression disappears into third-party noise.
        const { ours, foreign } = partitionBrowserErrors(["Uncaught RangeError: bad index"], {
            extensionBase: BASE,
            peerBase: PEER,
        });

        expect(ours).toEqual(["Uncaught RangeError: bad index"]);
        expect(foreign).toEqual([]);
    });
});

describe("failed request attribution", () => {
    const BASE = "/extensions/ComfyUI-OpenClaw";
    const PEER = "/extensions/openclaw-smoke-peer";
    const options = { extensionBase: BASE, peerBase: PEER, policy: POLICY };

    it("refuses to classify without the base the host actually serves", () => {
        expect(() => classifyFailedRequests(["/anything"], { policy: POLICY })).toThrow(
            SubjectError,
        );
    });

    it("excuses the host's own optional-file requests, which the console text cannot name", () => {
        const { ours, host, foreign } = classifyFailedRequests(
            [
                "http://127.0.0.1:8199/api/userdata/user.css",
                "http://127.0.0.1:8199/user.css",
                "http://127.0.0.1:8199/api/userdata/comfy.templates.json",
                "http://127.0.0.1:8199/api/userdata?dir=subgraphs&recurse=true",
            ],
            options,
        );
        expect(ours).toEqual([]);
        expect(foreign).toEqual([]);
        expect(host).toHaveLength(4);
    });

    it("never excuses one of our own requests, even dressed as a host route", () => {
        // The adversarial case the roadmap named: a URL whose tail matches a
        // pinned host entry but which is served from our own extension base.
        const { ours, host } = classifyFailedRequests(
            [`http://127.0.0.1:8199${BASE}/api/userdata/user.css`],
            options,
        );
        expect(host).toEqual([]);
        expect(ours).toHaveLength(1);
    });

    it("excuses a teardown abort on a core route", () => {
        // The browser giving up on an in-flight request when the page closes.
        // Charged to this product on the lane's first CI run, which is what
        // failed every test in the spec.
        const { ours, host } = classifyFailedRequests(
            [
                {
                    url: "http://127.0.0.1:8199/api/settings/Comfy.InstalledVersion",
                    errorText: "net::ERR_ABORTED",
                    label: "FAILED POST /api/settings/Comfy.InstalledVersion :: net::ERR_ABORTED",
                },
            ],
            options,
        );
        expect(ours).toEqual([]);
        expect(host).toHaveLength(1);
    });

    it("still charges an abort on one of our own modules to us", () => {
        // The direction that matters. Excusing a failure kind must not become a
        // blanket excuse: an abort under our own base is still our failure.
        const { ours, host } = classifyFailedRequests(
            [
                {
                    url: `http://127.0.0.1:8199${BASE}/openclaw_asset_refs.js`,
                    errorText: "net::ERR_ABORTED",
                    label: `FAILED GET ${BASE}/openclaw_asset_refs.js :: net::ERR_ABORTED`,
                },
            ],
            options,
        );
        expect(host).toEqual([]);
        expect(ours).toHaveLength(1);
    });

    it("does not excuse an unpinned failure kind on a core route", () => {
        const { ours, host } = classifyFailedRequests(
            [
                {
                    url: "http://127.0.0.1:8199/api/settings/Comfy.InstalledVersion",
                    errorText: "net::ERR_CONNECTION_REFUSED",
                    label: "FAILED POST /api/settings/Comfy.InstalledVersion :: net::ERR_CONNECTION_REFUSED",
                },
            ],
            options,
        );
        expect(host).toEqual([]);
        expect(ours).toHaveLength(1);
    });

    it("reads the failure kind from the structured field, never from the label", () => {
        // A label can be made to say anything. Only the browser's own errorText
        // decides, which is the same rule that moved attribution off console prose.
        const { ours, host } = classifyFailedRequests(
            [
                {
                    url: "http://127.0.0.1:8199/api/settings/Comfy.InstalledVersion",
                    errorText: "",
                    label: "FAILED POST /api/settings/Comfy.InstalledVersion :: net::ERR_ABORTED",
                },
            ],
            options,
        );
        expect(host).toEqual([]);
        expect(ours).toHaveLength(1);
    });

    it("does not excuse a path that merely starts with a pinned one", () => {
        const { ours, host } = classifyFailedRequests(
            ["http://127.0.0.1:8199/api/userdata-of-ours/secret.json"],
            options,
        );
        expect(host).toEqual([]);
        expect(ours).toHaveLength(1);
    });

    it("sets another pack's failed request aside", () => {
        const { ours, foreign } = classifyFailedRequests(
            ["http://127.0.0.1:8199/extensions/some-other-pack/thing.js"],
            options,
        );
        expect(ours).toEqual([]);
        expect(foreign).toHaveLength(1);
    });

    it("keeps an unattributable failed request on the failing side", () => {
        const { ours, host, foreign } = classifyFailedRequests(
            ["http://127.0.0.1:8199/some/route/nobody/claims"],
            options,
        );
        expect(host).toEqual([]);
        expect(foreign).toEqual([]);
        expect(ours).toHaveLength(1);
    });

    it("treats the peer fixture's own requests as ours, not as another pack", () => {
        const { ours, foreign } = classifyFailedRequests(
            [`http://127.0.0.1:8199${PEER}/peer_sidebar_tab.js`],
            options,
        );
        expect(foreign).toEqual([]);
        expect(ours).toHaveLength(1);
    });
});

describe("console messages the host owns", () => {
    it("recognises the contentless subresource echo, which names no file", () => {
        expect(
            isContentlessSubresourceEcho(
                "Failed to load resource: the server responded with a status of 404 (Not Found)",
            ),
        ).toBe(true);
        expect(isContentlessSubresourceEcho("Uncaught TypeError: x is not a function")).toBe(
            false,
        );
    });

    it("matches a pinned host message exactly, not by substring", () => {
        expect(
            isHostOwnedConsoleMessage(POLICY, "ComfyApp graph accessed before initialization"),
        ).toBe(true);
        expect(
            isHostOwnedConsoleMessage(
                POLICY,
                "OpenClaw broke because ComfyApp graph accessed before initialization",
            ),
        ).toBe(false);
    });

    it("defers the echo to the request classifier and sets the host's own line aside", () => {
        const { ours, host, echoes } = partitionBrowserErrors(
            [
                "Failed to load resource: the server responded with a status of 404 (Not Found)",
                "ComfyApp graph accessed before initialization",
                "Uncaught RangeError: bad index",
            ],
            { extensionBase: "/extensions/ComfyUI-OpenClaw", policy: POLICY },
        );
        expect(echoes).toHaveLength(1);
        expect(host).toEqual(["ComfyApp graph accessed before initialization"]);
        expect(ours).toEqual(["Uncaught RangeError: bad index"]);
    });

    it("sets nothing aside when no policy is supplied, because there is no second judge", () => {
        const { ours, host, echoes } = partitionBrowserErrors(
            [
                "Failed to load resource: the server responded with a status of 404 (Not Found)",
                "ComfyApp graph accessed before initialization",
            ],
            { extensionBase: "/extensions/ComfyUI-OpenClaw" },
        );
        expect(host).toEqual([]);
        expect(echoes).toEqual([]);
        expect(ours).toHaveLength(2);
    });
});

describe("probes a check declares for itself", () => {
    const BASE = "/extensions/ComfyUI-OpenClaw";
    const PROBE = "/api/view?filename=scene.glb&type=temp";

    it("sets aside exactly the request the check said it would provoke", () => {
        const { ours, declared } = classifyFailedRequests(
            [{ url: `http://127.0.0.1:8199${PROBE}`, label: `404 HEAD ${PROBE}` }],
            { extensionBase: BASE, policy: POLICY, expectedUrls: [PROBE] },
        );
        expect(ours).toEqual([]);
        expect(declared).toHaveLength(1);
    });

    it("matches the whole request including its query, not just the route", () => {
        // Declaring the temp probe must not excuse a different view request that
        // happens to hit the same route.
        const { ours, declared } = classifyFailedRequests(
            ["http://127.0.0.1:8199/api/view?filename=real_output.png&type=output"],
            { extensionBase: BASE, policy: POLICY, expectedUrls: [PROBE] },
        );
        expect(declared).toEqual([]);
        expect(ours).toHaveLength(1);
    });

    it("excuses nothing when a check declares nothing", () => {
        const { ours, declared } = classifyFailedRequests(
            [`http://127.0.0.1:8199${PROBE}`],
            { extensionBase: BASE, policy: POLICY },
        );
        expect(declared).toEqual([]);
        expect(ours).toHaveLength(1);
    });
});
