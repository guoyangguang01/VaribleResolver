import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type CSSProperties,
} from "react";
import {
  DEFAULT_LAYOUT,
  useWorkbenchLayout,
} from "../hooks/useWorkbenchLayout";
import { useThemePreference } from "../hooks/useThemePreference";
import type { InspectorTab } from "../components/program/InspectorPanel";
import type {
  EditorContextMenuRequest,
  SourceEditorHandle,
} from "../components/SourceEditor";
import {
  relocateBindingsAfterEdit,
  updateFileBindingLocator,
  type SourceEditorChange,
} from "../lib/relocation";
import {
  bindingsWithDefaultValues,
  LauncherError,
  FREE_PARAMETER_SCOPE,
  buildLaunchCommand,
  createAutoPositionLocator,
  createBindingFromSelection,
  createLaunchFile,
  createLocatorForMode,
  isFileBinding,
  isFreeBinding,
  parameterFileName,
  parameterKey,
  resolveLaunchBinding,
  type FileLaunchBinding,
  type LaunchBinding,
  type LaunchBindingDirection,
  type LaunchFile,
  type LaunchLocatorMode,
  type LocatorModeValues,
  type OutputExtraction,
} from "../lib/launcher";
import {
  type SourceRange,
} from "../lib/variables";
import {
  parseProjectFolder,
  serializeProjectFolder,
  type ProjectFolderPayload,
  type ProjectLaunchMode,
  type ProjectModule,
  type ProjectOutputSpec,
} from "../lib/projectFolder";
import {
  convertAwcArchive,
  type AwcConversionReport,
} from "../lib/awcProject";
import type { ProjectOutputContractResult } from "../lib/outputDiscovery";
import type { ThemePreference } from "../lib/theme";
import {
  executeProjectWithOverrides,
  mergeInputOverrides,
  type EffectiveInputValue,
  type ProjectInputOverride,
} from "../lib/projectExecution";
import { createDesktopExecutionAdapter } from "../lib/desktopExecutionAdapter";
import {
  buildRunParameterAfterReport,
  buildRunParameterBeforeReport,
} from "../lib/runParameterReport";
import {
  bindingName,
  errorMessage,
  locatorEditorState,
  locatorLabel,
  projectRevision,
  projectRevisionEquals,
  remapParameterReference,
  remapReferenceFile,
  selectionScore,
} from "../lib/programWorkspace";

const MAX_FILE_SIZE = 8 * 1024 * 1024;
const EMPTY_PROJECT_NAME = "未命名工程";
const DEFAULT_LOCATOR_MODE_VALUES: LocatorModeValues = {
  startRowIndex: 1,
  startColumnIndex: 0,
  endRowIndex: 1,
  endColumnIndex: 0,
  fieldIndex: 0,
  captureGroup: 0,
  occurrence: 0,
};
const EMPTY_PROJECT_REVISION = projectRevision({
  name: EMPTY_PROJECT_NAME,
  program: "",
  arguments: "",
  workingDirectory: "",
  launchMode: "direct",
  outputs: undefined,
  files: [],
  bindings: [],
  modules: [],
});

function timeoutMsFromInput(value: string): number | undefined {
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  if (!/^[1-9]\d*$/.test(trimmed)) return undefined;
  return Number(trimmed);
}

type NoticeTone = "neutral" | "success" | "error";
type PendingProjectAction = "new" | "open" | "awc" | "package";
type ParsedProjectFolder = ReturnType<typeof parseProjectFolder>;

type LeftSidebarTab = "files" | "parameters";

interface RunnerNotice {
  tone: NoticeTone;
  text: string;
}

interface PendingRange {
  filePath: string;
  range: SourceRange;
  select?: boolean;
}

interface EditorContextMenuState {
  x: number;
  y: number;
  range: SourceRange;
}

export function useProgramWorkspace() {

  const { layout, setLayout, beginResize, resizeWithKeyboard } =
    useWorkbenchLayout();
  const {
    themePreference,
    setThemePreference,
    resolvedTheme,
  } = useThemePreference();
  const [files, setFiles] = useState<LaunchFile[]>([]);
  const [projectName, setProjectName] = useState(EMPTY_PROJECT_NAME);
  const [projectPath, setProjectPath] = useState<string | null>(null);
  const [isBuiltInProject, setIsBuiltInProject] = useState(false);
  const [projectModules, setProjectModules] = useState<ProjectModule[]>([]);
  const [projectCreatedAt, setProjectCreatedAt] = useState<string | null>(
    null,
  );
  const [activeFilePath, setActiveFilePath] = useState<string | null>(
    () => files[0]?.path ?? null,
  );
  const [selection, setSelection] = useState<SourceRange>({
    start: 0,
    end: 0,
  });
  const [bindings, setBindings] = useState<LaunchBinding[]>([]);
  const [program, setProgram] = useState("");
  const [argumentText, setArgumentText] = useState("");
  const [workingDirectory, setWorkingDirectory] = useState("");
  const [timeoutMs, setTimeoutMs] = useState("");
  const [launchMode, setLaunchMode] =
    useState<ProjectLaunchMode>("direct");
  const [projectOutputs, setProjectOutputs] =
    useState<ProjectOutputSpec[] | undefined>(undefined);
  const [locatorMode, setLocatorMode] =
    useState<LaunchLocatorMode>("auto");
  const [editingBindingId, setEditingBindingId] = useState<string | null>(
    null,
  );
  const [locatorModeValues, setLocatorModeValues] =
    useState<LocatorModeValues>(() => ({ ...DEFAULT_LOCATOR_MODE_VALUES }));
  const [parameterQuery, setParameterQuery] = useState("");
  const [parameterDirection, setParameterDirection] = useState<
    "all" | LaunchBindingDirection
  >("all");
  const [collapsedTreeKeys, setCollapsedTreeKeys] = useState<Set<string>>(
    () => new Set(),
  );
  const [locatedBindingId, setLocatedBindingId] = useState<string | null>(
    null,
  );
  const [selectedParameterId, setSelectedParameterId] = useState<
    string | null
  >(null);
  const [notice, setNotice] = useState<RunnerNotice | null>(null);
  const [outputs, setOutputs] = useState<OutputExtraction[]>([]);
  const [outputContracts, setOutputContracts] = useState<
    ProjectOutputContractResult[]
  >([]);
  const [awcImportReport, setAwcImportReport] =
    useState<AwcConversionReport | null>(null);
  const [runtimeInputs, setRuntimeInputs] = useState<EffectiveInputValue[]>(
    [],
  );
  const [runDialogOpen, setRunDialogOpen] = useState(false);
  const [runPath, setRunPath] = useState<string | null>(null);
  const [runReportPath, setRunReportPath] = useState<string | null>(null);
  const [isRunning, setIsRunning] = useState(false);
  const [runtimeResult, setRuntimeResult] =
    useState<DesktopRunResult | null>(null);
  const [pendingRange, setPendingRange] = useState<PendingRange | null>(
    null,
  );
  const [editorContextMenu, setEditorContextMenu] =
    useState<EditorContextMenuState | null>(null);
  const [leftSidebarTab, setLeftSidebarTab] =
    useState<LeftSidebarTab>("files");
  const [inspectorTab, setInspectorTab] =
    useState<InspectorTab>("launch");
  const [inspectorDrawerOpen, setInspectorDrawerOpen] = useState(false);
  const [pendingProjectAction, setPendingProjectAction] =
    useState<PendingProjectAction | null>(null);
  const [savedRevision, setSavedRevision] = useState(
    EMPTY_PROJECT_REVISION,
  );

  const fileInputRef = useRef<HTMLInputElement>(null);
  const editorRef = useRef<SourceEditorHandle>(null);
  const editorContextMenuRef = useRef<HTMLDivElement>(null);
  const themeMenuRef = useRef<HTMLDetailsElement>(null);
  const runAbortControllerRef = useRef<AbortController | null>(null);
  const defaultProjectLoadStartedRef = useRef(false);
  const filesRef = useRef(files);
  const bindingsRef = useRef(bindings);
  filesRef.current = files;
  bindingsRef.current = bindings;
  const desktopApi = window.programStudio;
  const currentRevision = useMemo(
    () =>
      projectRevision({
        name: projectName,
        program,
        arguments: argumentText,
        workingDirectory,
        launchMode,
        timeoutMs: timeoutMsFromInput(timeoutMs),
        outputs: projectOutputs,
        files,
        bindings,
        modules: projectModules,
      }),
    [
      argumentText,
      bindings,
      files,
      launchMode,
      projectOutputs,
      program,
      projectName,
      projectModules,
      timeoutMs,
      workingDirectory,
    ],
  );
  const isDirty = !projectRevisionEquals(
    currentRevision,
    savedRevision,
  );

  useEffect(() => {
    desktopApi?.setDirty?.(isDirty);
    if (desktopApi) return;

    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      if (!isDirty) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => {
      window.removeEventListener("beforeunload", handleBeforeUnload);
    };
  }, [desktopApi, isDirty]);

  useEffect(() => {
    if (!notice || notice.tone === "error") return;
    const timeout = window.setTimeout(() => setNotice(null), 5000);
    return () => window.clearTimeout(timeout);
  }, [notice]);

  useEffect(() => {
    if (!editorContextMenu) return;
    const focusFrame = requestAnimationFrame(() => {
      editorContextMenuRef.current
        ?.querySelector<HTMLButtonElement>("button")
        ?.focus();
    });
    const closeMenu = () => setEditorContextMenu(null);
    const handlePointerDown = (event: PointerEvent) => {
      if (
        event.target instanceof Node &&
        editorContextMenuRef.current?.contains(event.target)
      ) {
        return;
      }
      closeMenu();
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      closeMenu();
      editorRef.current?.focus();
    };
    window.addEventListener("pointerdown", handlePointerDown);
    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("blur", closeMenu);
    window.addEventListener("resize", closeMenu);
    document.addEventListener("scroll", closeMenu, true);
    return () => {
      cancelAnimationFrame(focusFrame);
      window.removeEventListener("pointerdown", handlePointerDown);
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("blur", closeMenu);
      window.removeEventListener("resize", closeMenu);
      document.removeEventListener("scroll", closeMenu, true);
    };
  }, [editorContextMenu]);

  const activeFile =
    files.find((file) => file.path === activeFilePath) ??
    files[0] ??
    null;
  const activeBindings = useMemo(
    () =>
      activeFile
        ? bindings.filter(
            (binding): binding is FileLaunchBinding =>
              isFileBinding(binding) &&
              binding.filePath === activeFile.path,
          )
        : [],
    [activeFile, bindings],
  );
  const selectedText =
    activeFile && selection.end > selection.start
      ? activeFile.content.slice(selection.start, selection.end)
      : "";
  const editorContextText =
    activeFile && editorContextMenu
      ? activeFile.content.slice(
          editorContextMenu.range.start,
          editorContextMenu.range.end,
        )
      : "";
  const filesByPath = useMemo(
    () => new Map(files.map((file) => [file.path, file])),
    [files],
  );
  const outputsByParameterKey = useMemo(
    () =>
      new Map(
        outputs.map((output) => [output.parameterKey, output]),
      ),
    [outputs],
  );
  const editingBinding = bindings.find(
    (binding) => parameterKey(binding) === editingBindingId,
  );
  const visibleBindings = useMemo(() => {
    const query = parameterQuery.trim().toLowerCase();
    return bindings.filter((binding) => {
      if (
        parameterDirection !== "all" &&
        binding.direction !== parameterDirection
      ) {
        return false;
      }
      if (!query) return true;
      return `${binding.name} ${binding.module ?? ""} ${
        isFileBinding(binding)
          ? binding.filePath
          : FREE_PARAMETER_SCOPE
      } ${
        binding.inputReference ?? ""
      } ${binding.parameterType} ${binding.defaultValue} ${
        binding.unit
      } ${binding.description} ${locatorLabel(binding)}`
        .toLowerCase()
        .includes(query);
    });
  }, [bindings, parameterDirection, parameterQuery]);
  const parameterFileGroups = useMemo(() => {
    const groups = new Map<
      string,
      {
        path: string;
        name: string;
        order: number;
        inputs: LaunchBinding[];
        outputs: LaunchBinding[];
      }
    >();
    for (const [index, module] of projectModules.entries()) {
      groups.set(module.name, {
        path: module.name,
        name: module.name,
        order: module.order || index + 1,
        inputs: [],
        outputs: [],
      });
    }
    for (const binding of visibleBindings) {
      const name = isFreeBinding(binding)
        ? FREE_PARAMETER_SCOPE
        : binding.module?.trim() ||
          parameterFileName(binding.filePath).replace(/\.[^.]+$/, "");
      const group = groups.get(name) ?? {
        path: name,
        name,
        order: groups.size + 1,
        inputs: [],
        outputs: [],
      };
      if (binding.direction === "input") group.inputs.push(binding);
      else group.outputs.push(binding);
      groups.set(name, group);
    }
    const result = [...groups.values()]
      .filter(
        (group) => group.inputs.length > 0 || group.outputs.length > 0,
      )
      .sort((left, right) => left.order - right.order);
    return result;
  }, [projectModules, visibleBindings]);
  const selectedParameter =
    visibleBindings.find(
      (binding) => parameterKey(binding) === selectedParameterId,
    ) ??
    visibleBindings[0] ??
    null;
  const previewBindings = useMemo(
    () => bindingsWithDefaultValues(bindings),
    [bindings],
  );
  const commandPreview = useMemo(() => {
    try {
      return buildLaunchCommand(
        program,
        argumentText,
        previewBindings,
        desktopApi?.platform ?? "win32",
      );
    } catch (error) {
      return `参数错误：${errorMessage(error)}`;
    }
  }, [argumentText, desktopApi?.platform, previewBindings, program]);
  const selectedBinding = useMemo(() => {
    if (
      !activeFile ||
      selection.end <= selection.start ||
      activeBindings.length === 0
    ) {
      return null;
    }
    return (
      activeBindings
        .flatMap((binding) => {
          if (binding.locatorInvalid) return [];
          try {
            const resolved = resolveLaunchBinding(
              activeFile.content,
              binding.locator,
            );
            let score = selectionScore(selection, resolved);
            return score > 0 ? [{ binding, score }] : [];
          } catch {
            return [];
          }
        })
        .sort((first, second) => second.score - first.score)[0]?.binding ??
      null
    );
  }, [activeBindings, activeFile, selection]);
  const scrollParameterRow = useCallback((key: string) => {
    setLeftSidebarTab("parameters");
    setLayout((current) =>
      current.leftCollapsed
        ? { ...current, leftCollapsed: false }
        : current,
    );
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        const row = document.querySelector<HTMLElement>(
          `[data-parameter-key="${CSS.escape(key)}"]`,
        );
        const body = row?.closest<HTMLElement>(
          ".runner-parameter-tree-body",
        );
        if (!row || !body) return;
        const rowRect = row.getBoundingClientRect();
        const bodyRect = body.getBoundingClientRect();
        if (
          rowRect.top < bodyRect.top ||
          rowRect.bottom > bodyRect.bottom
        ) {
          body.scrollTop +=
            rowRect.top -
            bodyRect.top -
            (body.clientHeight - rowRect.height) / 2;
        }
      });
    });
  }, []);
  const allBindingHighlightRanges = useMemo<SourceRange[]>(() => {
    if (!activeFile) return [];
    const ranges = activeBindings
      .flatMap((binding) => {
        if (binding.locatorInvalid) return [];
        try {
          const resolved = resolveLaunchBinding(
            activeFile.content,
            binding.locator,
          );
          return [{ start: resolved.start, end: resolved.end }];
        } catch {
          return [];
        }
      })
      .sort(
        (first, second) =>
          first.start - second.start || first.end - second.end,
      );
    return ranges.reduce<SourceRange[]>((merged, range) => {
      const previous = merged.at(-1);
      if (previous && range.start <= previous.end) {
        previous.end = Math.max(previous.end, range.end);
      } else {
        merged.push({ ...range });
      }
      return merged;
    }, []);
  }, [activeBindings, activeFile]);
  const editorHighlightRanges = allBindingHighlightRanges;

  useEffect(() => {
    if (!activeFilePath && files[0]) {
      setActiveFilePath(files[0].path);
    }
    if (
      activeFilePath &&
      !files.some((file) => file.path === activeFilePath)
    ) {
      setActiveFilePath(files[0]?.path ?? null);
    }
  }, [activeFilePath, files]);

  useEffect(() => {
    if (
      !pendingRange ||
      pendingRange.filePath !== activeFilePath ||
      !activeFile
    ) {
      return;
    }
    const animation = requestAnimationFrame(() => {
      if (pendingRange.select === false) {
        editorRef.current?.scrollToRange(
          pendingRange.range.start,
          pendingRange.range.end,
        );
      } else {
        editorRef.current?.selectRange(
          pendingRange.range.start,
          pendingRange.range.end,
        );
        setSelection(pendingRange.range);
      }
      setPendingRange(null);
    });
    return () => cancelAnimationFrame(animation);
  }, [activeFile, activeFilePath, pendingRange]);

  useEffect(() => {
    if (!activeFile || selection.end <= selection.start) return;
    const startRow =
      activeFile.content.slice(0, selection.start).split("\n").length;
    const endRow =
      activeFile.content.slice(0, selection.end).split("\n").length;
    const startLineStart =
      activeFile.content.lastIndexOf("\n", selection.start - 1) + 1;
    const endLineStart =
      activeFile.content.lastIndexOf("\n", selection.end - 1) + 1;
    const autoLocator =
      locatorMode === "auto"
        ? createAutoPositionLocator(activeFile, selection)
        : null;
    setLocatorModeValues((current) => ({
      ...current,
      startRowIndex: startRow,
      startColumnIndex: selection.start - startLineStart,
      endRowIndex: endRow,
      endColumnIndex: selection.end - endLineStart,
      tokenRange: autoLocator?.tokenRange,
    }));
  }, [
    activeFile,
    editingBindingId,
    locatorMode,
    selection.end,
    selection.start,
  ]);

  useEffect(() => {
    if (!selectedBinding) {
      if (!editingBindingId) setLocatedBindingId(null);
      return;
    }
    if (
      !visibleBindings.some(
        (binding) =>
          parameterKey(binding) === parameterKey(selectedBinding),
      )
    ) {
      setParameterQuery("");
      setParameterDirection("all");
      return;
    }
    setLocatedBindingId(parameterKey(selectedBinding));
    setSelectedParameterId(parameterKey(selectedBinding));
    setLeftSidebarTab("parameters");
    if (!editingBindingId) {
      setInspectorTab("parameter");
    }
    scrollParameterRow(parameterKey(selectedBinding));
  }, [
    editingBindingId,
    scrollParameterRow,
    selectedBinding,
    visibleBindings,
  ]);

  useEffect(() => {
    if (visibleBindings.length === 0) {
      setSelectedParameterId(null);
      return;
    }
    if (
      !selectedParameterId ||
      !visibleBindings.some(
        (binding) => parameterKey(binding) === selectedParameterId,
      )
    ) {
      setSelectedParameterId(parameterKey(visibleBindings[0]));
    }
  }, [selectedParameterId, visibleBindings]);

  const updateFile = useCallback(
    (filePath: string, change: SourceEditorChange) => {
      const currentFiles = filesRef.current;
      const currentBindings = bindingsRef.current;
      const file = currentFiles.find(
        (candidate) => candidate.path === filePath,
      );
      if (!file) return;
      const relocated = relocateBindingsAfterEdit(
        filePath,
        file.content,
        change.value,
        change.changes,
        currentBindings,
      );
      const nextFiles = currentFiles.map((candidate) =>
          candidate.path === filePath
            ? {
                ...candidate,
                content: change.value,
                size: new Blob([change.value]).size,
              }
            : candidate,
      );
      filesRef.current = nextFiles;
      bindingsRef.current = relocated.bindings;
      setFiles(nextFiles);
      setBindings(relocated.bindings);
      setOutputs([]);
      if (relocated.invalidatedParameterKeys.length > 0) {
        setNotice({
          tone: "error",
          text: `编辑导致 ${relocated.invalidatedParameterKeys.length} 个参数定位失效，请重新设置定位。`,
        });
      }
    },
    [],
  );

  const mergeImportedFiles = (
    imported: LaunchFile[],
    rejected: string[] = [],
    sourceLabel = "已导入",
  ) => {
    if (imported.length === 0) {
      setNotice({
        tone: "error",
        text: rejected.join("；") || "没有可导入的文件。",
      });
      return;
    }

    const importedByPath = new Map(
      imported.map((file) => [file.path, file]),
    );
    let nextFiles = files.map((file) => {
      const replacement = importedByPath.get(file.path);
      if (!replacement) return file;
      importedByPath.delete(file.path);
      return {
        ...file,
        content: replacement.content,
        lineEnding: replacement.lineEnding,
        size: replacement.size,
      };
    });
    nextFiles = [...nextFiles, ...importedByPath.values()];
    setFiles(nextFiles);

    const activeReplacement = activeFile
      ? nextFiles.find((file) => file.path === activeFile.path)
      : null;
    setActiveFilePath(
      activeReplacement?.path ?? nextFiles[0]?.path ?? null,
    );
    setOutputs([]);
    setOutputContracts([]);
    setRuntimeResult(null);
    setRuntimeInputs([]);
    setRunDialogOpen(false);
    setRunPath(null);
    setRunReportPath(null);
    const replaced = imported.filter((file) =>
      files.some((existing) => existing.path === file.path),
    ).length;
    setNotice({
      tone: rejected.length > 0 ? "neutral" : "success",
      text: [
        `${sourceLabel} ${imported.length} 个文件`,
        replaced > 0 ? `更新 ${replaced} 个同名文件` : "",
        ...rejected,
      ]
        .filter(Boolean)
        .join("；"),
    });
  };

  const importFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const imported: LaunchFile[] = [];
    const rejected: string[] = [];
    const importedNames = new Set<string>();

    for (const file of Array.from(fileList)) {
      const fileName = parameterFileName(file.name).trim();
      const normalizedName = fileName.toLowerCase();
      if (importedNames.has(normalizedName)) {
        rejected.push(`${fileName}：同一批文件中名称重复`);
        continue;
      }
      importedNames.add(normalizedName);
      if (file.size > MAX_FILE_SIZE) {
        rejected.push(`${fileName}：超过 8 MB`);
        continue;
      }
      const raw = await file.text();
      if (raw.includes("\u0000")) {
        rejected.push(`${fileName}：包含二进制内容`);
        continue;
      }
      imported.push(createLaunchFile(`files/${fileName}`, raw));
    }

    mergeImportedFiles(imported, rejected);
  };

  const openFiles = async () => {
    if (!desktopApi) {
      fileInputRef.current?.click();
      return;
    }
    try {
      const selected = await desktopApi.selectFiles();
      const imported: LaunchFile[] = [];
      const rejected: string[] = [];
      const importedNames = new Set<string>();
      for (const file of selected) {
        const fileName = parameterFileName(file.name).trim();
        const normalizedName = fileName.toLowerCase();
        if (importedNames.has(normalizedName)) {
          rejected.push(`${fileName}：同一批文件中名称重复`);
          continue;
        }
        importedNames.add(normalizedName);
        imported.push(
          createLaunchFile(`files/${fileName}`, file.content),
        );
      }
      mergeImportedFiles(imported, rejected, "已从本机载入");
    } catch (error) {
      setNotice({ tone: "error", text: errorMessage(error) });
    }
  };

  const startNewProject = () => {
    if (isRunning) {
      setNotice({
        tone: "error",
        text: "程序运行中，无法新建工程。请等待当前运行结束。",
      });
      return;
    }
    setFiles([]);
    setProjectName(EMPTY_PROJECT_NAME);
    setProjectPath(null);
    setIsBuiltInProject(false);
    setProjectModules([]);
    setProjectCreatedAt(null);
    setActiveFilePath(null);
    setSelection({ start: 0, end: 0 });
    setBindings([]);
    setProgram("");
    setArgumentText("");
    setWorkingDirectory("");
    setTimeoutMs("");
    setLaunchMode("direct");
    setProjectOutputs(undefined);
    setLocatorMode("auto");
    setEditingBindingId(null);
    setLocatorModeValues({ ...DEFAULT_LOCATOR_MODE_VALUES });
    setParameterQuery("");
    setParameterDirection("all");
    setCollapsedTreeKeys(new Set());
    setLocatedBindingId(null);
    setSelectedParameterId(null);
    setOutputs([]);
    setOutputContracts([]);
    setRuntimeResult(null);
    setRuntimeInputs([]);
    setRunDialogOpen(false);
    setRunPath(null);
    setRunReportPath(null);
    setPendingRange(null);
    setEditorContextMenu(null);
    setLeftSidebarTab("files");
    setInspectorTab("launch");
    setInspectorDrawerOpen(false);
    setPendingProjectAction(null);
    setSavedRevision(EMPTY_PROJECT_REVISION);
    setNotice({
      tone: "success",
      text: "已新建空白工程。",
    });
  };

  const requestNewProject = () => {
    if (isRunning) {
      setNotice({
        tone: "error",
        text: "程序运行中，无法新建工程。请等待当前运行结束。",
      });
      return;
    }
    if (isDirty) {
      setPendingProjectAction("new");
      return;
    }
    startNewProject();
  };

  const applyLoadedProject = (
    parsed: ParsedProjectFolder,
    folderPath: string | null,
    builtIn: boolean,
    noticeText: string,
  ) => {
    const loadedFiles = builtIn
      ? parsed.files.map((file) => ({
          path: file.path,
          roles: file.roles,
          name: file.name,
          content: file.content,
          lineEnding: file.lineEnding,
          size: file.size,
        }))
      : parsed.files;
    setProjectName(parsed.manifest.name);
    setProjectPath(folderPath);
    setIsBuiltInProject(builtIn);
    setProjectModules(parsed.manifest.modules);
    setProjectCreatedAt(parsed.manifest.createdAt);
    setFiles(loadedFiles);
    setBindings(parsed.bindings);
    const firstKey = parsed.bindings[0]
      ? parameterKey(parsed.bindings[0])
      : null;
    setSelectedParameterId(firstKey);
    setLocatedBindingId(firstKey);
    if (parsed.bindings[0]) {
      scrollParameterRow(firstKey!);
    }
    setProgram(parsed.launch.program);
    setArgumentText(parsed.launch.arguments);
    setWorkingDirectory(parsed.launch.workingDirectory);
    setTimeoutMs(
      parsed.launch.timeoutMs !== undefined
        ? String(parsed.launch.timeoutMs)
        : "",
    );
    setLaunchMode(parsed.launch.mode);
    setProjectOutputs(parsed.outputs);
    setActiveFilePath(loadedFiles[0]?.path ?? null);
    setSelection({ start: 0, end: 0 });
    setOutputs([]);
    setRuntimeResult(null);
    setRuntimeInputs([]);
    setRunDialogOpen(false);
    setRunPath(null);
    setRunReportPath(null);
    setEditingBindingId(null);
    setLeftSidebarTab("parameters");
    setInspectorTab("parameter");
    setSavedRevision(
      projectRevision({
        name: parsed.manifest.name,
        program: parsed.launch.program,
        arguments: parsed.launch.arguments,
        workingDirectory: parsed.launch.workingDirectory,
        launchMode: parsed.launch.mode,
        timeoutMs: parsed.launch.timeoutMs,
        outputs: parsed.outputs,
        files: loadedFiles,
        bindings: parsed.bindings,
        modules: parsed.manifest.modules,
      }),
    );
    const firstFile = loadedFiles[0];
    const firstBinding = firstFile
      ? parsed.bindings.find(
          (binding): binding is FileLaunchBinding =>
            isFileBinding(binding) &&
            binding.filePath === firstFile.path,
        )
      : null;
    if (firstFile && firstBinding) {
      const resolved = resolveLaunchBinding(
        firstFile.content,
        firstBinding.locator,
      );
      setPendingRange({
        filePath: firstFile.path,
        range: { start: resolved.start, end: resolved.end },
        select: false,
      });
    }
    setNotice({ tone: "success", text: noticeText });
  };

  const loadDefaultProject = async () => {
    if (!desktopApi) {
      setNotice({
        tone: "error",
        text: "Electron 桌面接口不可用，无法打开默认测试工程。",
      });
      return;
    }
    try {
      const raw = await desktopApi.openDefaultProject();
      const parsed = parseProjectFolder(raw);
      const folderPath =
        raw &&
        typeof raw === "object" &&
        "folderPath" in raw &&
        typeof raw.folderPath === "string"
          ? raw.folderPath
          : null;
      applyLoadedProject(
        parsed,
        folderPath,
        true,
        `已打开默认测试工程“${parsed.manifest.name}”：${parsed.files.length} 个路径文件，${parsed.bindings.length} 个标准参数。`,
      );
    } catch (error) {
      setNotice({ tone: "error", text: errorMessage(error) });
    }
  };

  const loadFa1Example = () => {
    void loadDefaultProject();
  };

  useEffect(() => {
    if (defaultProjectLoadStartedRef.current) return;
    defaultProjectLoadStartedRef.current = true;
    void loadDefaultProject();
  }, []);

  const saveProjectFolder = async (
    requestedMode: "auto" | "save" | "saveAs" = "auto",
  ) => {
    if (!desktopApi) {
      setNotice({
        tone: "neutral",
        text: "Electron 桌面接口不可用，请重新启动客户端。",
      });
      return null;
    }
    try {
      const mode =
        isBuiltInProject
          ? "saveAs"
          : requestedMode === "save" && !projectPath
            ? "saveAs"
            : requestedMode === "auto"
              ? projectPath
                ? "save"
                : "saveAs"
              : requestedMode;
      const payload: ProjectFolderPayload = serializeProjectFolder({
        name: projectName,
        program,
        arguments: argumentText,
        workingDirectory,
        launchMode,
        timeoutMs: timeoutMsFromInput(timeoutMs),
        outputs: projectOutputs,
        files,
        bindings,
        modules: projectModules,
        createdAt: projectCreatedAt ?? undefined,
      });
      const saved = await desktopApi.saveProject(
        payload,
        mode === "save"
          ? { mode: "save", path: projectPath ?? undefined }
          : { mode: "saveAs", sourcePath: projectPath ?? undefined },
      );
      if (!saved) return null;
      setProjectName(payload.manifest.name);
      setProjectPath(saved.path);
      setIsBuiltInProject(false);
      setProjectModules(payload.manifest.modules);
      setProjectCreatedAt(payload.manifest.createdAt);
      const pathByPreviousPath = new Map(
        files.map((file, index) => [
          file.path,
          payload.manifest.files[index]?.path ?? file.path,
        ]),
      );
      const savedFiles = files.map((file) => ({
        ...file,
        path: pathByPreviousPath.get(file.path) ?? file.path,
        roles:
          payload.manifest.files.find(
            (entry) => entry.path === pathByPreviousPath.get(file.path),
          )?.roles ?? file.roles,
      }));
      const savedBindings = bindings.map((binding) =>
        isFileBinding(binding)
          ? {
              ...binding,
              filePath:
                pathByPreviousPath.get(binding.filePath) ?? binding.filePath,
            }
          : binding,
      );
      setFiles(savedFiles);
      setBindings(savedBindings);
      setSavedRevision(
        projectRevision({
          name: payload.manifest.name,
          program,
          arguments: argumentText,
          workingDirectory,
          launchMode,
          timeoutMs: timeoutMsFromInput(timeoutMs),
          outputs: payload.outputs.outputs,
          files: savedFiles,
          bindings: savedBindings,
          modules: payload.manifest.modules,
        }),
      );
      setProjectOutputs(payload.outputs.outputs);
      setNotice({
        tone: "success",
        text:
          mode === "save"
            ? `工程已保存：${saved.path}`
            : `工程已另存为：${saved.path}`,
      });
      return { payload, path: saved.path };
    } catch (error) {
      setNotice({ tone: "error", text: errorMessage(error) });
      return null;
    }
  };

  const openProjectFolder = async () => {
    if (!desktopApi) {
      setNotice({
        tone: "neutral",
        text: "Electron 桌面接口不可用，请重新启动客户端。",
      });
      return;
    }
    try {
      const raw = await desktopApi.openProject();
      if (!raw) return;
      const parsed = parseProjectFolder(raw);
      const folderPath =
        raw &&
        typeof raw === "object" &&
        "folderPath" in raw &&
        typeof raw.folderPath === "string"
          ? raw.folderPath
          : null;
      applyLoadedProject(
        parsed,
        folderPath,
        false,
        `已加载工程“${parsed.manifest.name}”：${parsed.files.length} 个文件，${parsed.bindings.length} 个参数。`,
      );
    } catch (error) {
      setNotice({ tone: "error", text: errorMessage(error) });
    }
  };

  const restoreProjectBackup = async () => {
    if (!desktopApi) {
      setNotice({
        tone: "neutral",
        text: "Electron 桌面接口不可用，请重新启动客户端。",
      });
      return;
    }
    if (isRunning) {
      setNotice({
        tone: "error",
        text: "程序运行中，无法恢复工程备份。",
      });
      return;
    }
    if (!projectPath) {
      setNotice({
        tone: "error",
        text: "当前工程尚未保存，没有可恢复的上一版本备份。",
      });
      return;
    }
    if (
      isDirty &&
      !window.confirm(
        "恢复上一版本备份会替换当前工程目录，尚未保存的修改将丢失。是否继续？",
      )
    ) {
      return;
    }
    try {
      const raw = await desktopApi.restoreProjectBackup(projectPath);
      const parsed = parseProjectFolder(raw);
      applyLoadedProject(
        parsed,
        projectPath,
        false,
        `已从上一版本备份恢复工程“${parsed.manifest.name}”。`,
      );
      setNotice({
        tone: "success",
        text: "已恢复上一版本备份，工程目录已重新加载。",
      });
    } catch (error) {
      setNotice({ tone: "error", text: errorMessage(error) });
    }
  };

  const openAwcProject = async () => {
    if (!desktopApi) {
      setNotice({
        tone: "neutral",
        text: "Electron 桌面接口不可用，请重新启动客户端。",
      });
      return;
    }
    try {
      const archive = await desktopApi.openAwcProject();
      if (!archive) return;
      const converted = convertAwcArchive(archive);
      const parsed = parseProjectFolder(converted.project);
      const report = converted.report;
      const warningText =
        report.summary.warnings > 0 || report.summary.ignoredEntries > 0
          ? `；忽略 ${report.summary.ignoredEntries} 项，发现 ${report.summary.warnings} 个转换提示，请检查参数后再保存`
          : "";
      applyLoadedProject(
        parsed,
        null,
        false,
        `已导入 AWC“${archive.name}”：转换 ${report.summary.convertedFiles} 个文件，${report.summary.convertedParameters} 个参数，改写 ${report.summary.rewrittenPaths} 条路径${warningText}。`,
      );
      setAwcImportReport(report);
      setSavedRevision(EMPTY_PROJECT_REVISION);
      if (report.summary.warnings > 0 || report.summary.ignoredEntries > 0) {
        setNotice({
          tone: "neutral",
          text: `已导入 AWC 工程：忽略 ${report.summary.ignoredEntries} 项，转换提示 ${report.summary.warnings} 个。${
            converted.warnings[0]
              ? `首个提示：${converted.warnings[0]}`
              : report.ignoredEntries[0]
                ? `已忽略：${report.ignoredEntries[0].archivePath}（${report.ignoredEntries[0].detail}）`
                : ""
          }`,
        });
      }
    } catch (error) {
      setNotice({ tone: "error", text: errorMessage(error) });
    }
  };

  const importProjectPackage = async () => {
    if (!desktopApi) {
      setNotice({
        tone: "neutral",
        text: "Electron 桌面接口不可用，请重新启动客户端。",
      });
      return;
    }
    try {
      const raw = await desktopApi.importProjectPackage();
      if (!raw) return;
      const parsed = parseProjectFolder(raw);
      const folderPath =
        raw &&
        typeof raw === "object" &&
        "folderPath" in raw &&
        typeof raw.folderPath === "string"
          ? raw.folderPath
          : null;
      applyLoadedProject(
        parsed,
        folderPath,
        false,
        `已导入工程包“${parsed.manifest.name}”：${parsed.files.length} 个文件，${parsed.bindings.length} 个参数。`,
      );
    } catch (error) {
      setNotice({ tone: "error", text: errorMessage(error) });
    }
  };

  const requestImportAwc = () => {
    if (isRunning) {
      setNotice({
        tone: "error",
        text: "程序运行中，无法导入 AWC。请等待当前运行结束。",
      });
      return;
    }
    if (isDirty) {
      setPendingProjectAction("awc");
      return;
    }
    void openAwcProject();
  };

  const requestImportProjectPackage = () => {
    if (isRunning) {
      setNotice({
        tone: "error",
        text: "程序运行中，无法导入工程包。请等待当前运行结束。",
      });
      return;
    }
    if (isDirty) {
      setPendingProjectAction("package");
      return;
    }
    void importProjectPackage();
  };

  const exportProjectPackage = async () => {
    if (!desktopApi) {
      setNotice({
        tone: "neutral",
        text: "Electron 桌面接口不可用，请重新启动客户端。",
      });
      return;
    }
    if (isRunning) {
      setNotice({
        tone: "error",
        text: "程序运行中，无法导出工程包。请等待当前运行结束。",
      });
      return;
    }
    const saved = await saveProjectFolder("auto");
    if (!saved) return;
    try {
      const result = await desktopApi.exportProjectPackage(saved.path);
      if (!result) return;
      setNotice({
        tone: "success",
        text: `工程包已导出：${result.path}`,
      });
    } catch (error) {
      setNotice({ tone: "error", text: errorMessage(error) });
    }
  };

  const exportDiagnostics = async () => {
    if (!desktopApi) {
      setNotice({
        tone: "neutral",
        text: "Electron 桌面接口不可用，请重新启动客户端。",
      });
      return;
    }
    try {
      const exported = await desktopApi.exportDiagnostics(projectPath);
      if (!exported) return;
      setNotice({
        tone: "success",
        text: `诊断信息已导出：${exported.path}`,
      });
    } catch (error) {
      setNotice({ tone: "error", text: errorMessage(error) });
    }
  };

  const removeFile = (filePath: string) => {
    const nextFiles = files.filter((file) => file.path !== filePath);
    setFiles(nextFiles);
    setProjectModules((current) =>
      current
        .map((module) => ({
          ...module,
          files: module.files.filter((path) => path !== filePath),
        }))
        .filter((module) => module.files.length > 0),
    );
    setBindings((current) =>
      current.filter((binding) => binding.filePath !== filePath),
    );
    setOutputs([]);
    if (activeFilePath === filePath) {
      setActiveFilePath(nextFiles[0]?.path ?? null);
      setSelection({ start: 0, end: 0 });
    }
  };

  const moveFile = (previousPath: string, requestedPath: string) => {
    const nextPath = requestedPath.trim();
    if (!nextPath || nextPath === previousPath) return;
    if (files.some((file) => file.path === nextPath)) {
      setNotice({
        tone: "error",
        text: `文件路径已存在：${nextPath}`,
      });
      return;
    }
    const slash = Math.max(
      nextPath.lastIndexOf("/"),
      nextPath.lastIndexOf("\\"),
    );
    const nextName = nextPath.slice(slash + 1) || nextPath;
    const keyRemap = new Map(
      bindings
        .filter((binding) => binding.filePath === previousPath)
        .map((binding) => [
          parameterKey(binding),
          `${parameterFileName(nextPath)}.${binding.name}`,
        ]),
    );
    setFiles((current) =>
      current.map((file) =>
        file.path === previousPath
          ? {
              ...file,
              path: nextPath,
              name: nextName,
            }
          : file,
      ),
    );
    setBindings((current) =>
      current.map((binding) => {
        if (!isFileBinding(binding)) {
          return {
            ...binding,
            inputReference: remapReferenceFile(
              binding.inputReference,
              previousPath,
              nextPath,
            ),
          };
        }
        return {
          ...binding,
          filePath:
            binding.filePath === previousPath
              ? nextPath
              : binding.filePath,
          inputReference: remapReferenceFile(
            binding.inputReference,
            previousPath,
            nextPath,
          ),
        };
      }),
    );
    const remapStateKey = (current: string | null) =>
      current ? (keyRemap.get(current) ?? current) : current;
    setSelectedParameterId(remapStateKey);
    setLocatedBindingId(remapStateKey);
    setEditingBindingId(remapStateKey);
    if (activeFilePath === previousPath) {
      setActiveFilePath(nextPath);
    }
    setProjectModules((current) =>
      current.map((module) => ({
        ...module,
        files: module.files.map((path) =>
          path === previousPath ? nextPath : path,
        ),
      })),
    );
    setNotice({ tone: "success", text: `文件路径已更新为 ${nextPath}` });
  };

  const addBinding = (
    direction: LaunchBindingDirection,
    bindingRange = selection,
  ) => {
    if (!activeFile) return;
    try {
      const created = createBindingFromSelection(
        activeFile,
        bindingRange,
        direction,
      );
      const nextBinding = {
        ...created,
        name: bindingName(
          created.name,
          direction,
          isFileBinding(created)
            ? created.filePath
            : FREE_PARAMETER_SCOPE,
          bindings,
        ),
      };
      setBindings((current) => [...current, nextBinding]);
      const nextKey = parameterKey(nextBinding);
      setLocatedBindingId(nextKey);
      setSelectedParameterId(nextKey);
      setLeftSidebarTab("parameters");
      setInspectorTab("parameter");
      setLayout((current) =>
        current.leftCollapsed
          ? { ...current, leftCollapsed: false }
          : current,
      );
      scrollParameterRow(nextKey);
      setOutputs([]);
      setNotice({
        tone: "success",
        text:
          direction === "input"
            ? `已生成输入参数“${nextBinding.name}”。`
            : `已生成输出参数“${nextBinding.name}”。`,
      });
    } catch (error) {
      setNotice({ tone: "error", text: errorMessage(error) });
    }
  };

  const handleEditorContextMenu = (
    request: EditorContextMenuRequest,
  ) => {
    setSelection(request.range);
    setEditorContextMenu({
      x: Math.max(8, Math.min(request.x, window.innerWidth - 232)),
      y: Math.max(8, Math.min(request.y, window.innerHeight - 132)),
      range: request.range,
    });
  };

  const addFreeParameter = (direction: LaunchBindingDirection) => {
    const name = bindingName(
      direction === "input" ? "自由输入" : "自由输出",
      direction,
      FREE_PARAMETER_SCOPE,
      bindings,
    );
    const binding: LaunchBinding = {
      scope: "free",
      name,
      direction,
      value: "",
      parameterType: "text",
      defaultValue: "",
      unit: "",
      description:
        direction === "input"
          ? "手动输入的运行参数，不关联文件。"
          : "手动赋值的输出参数，不执行文件提取。",
    };
    const key = parameterKey(binding);
    setBindings((current) => [...current, binding]);
    setSelectedParameterId(key);
    setLocatedBindingId(key);
    setParameterDirection("all");
    setParameterQuery("");
    setLeftSidebarTab("parameters");
    setInspectorTab("parameter");
    setLayout((current) =>
      current.leftCollapsed
        ? { ...current, leftCollapsed: false }
        : current,
    );
    scrollParameterRow(key);
    setNotice({
      tone: "success",
      text: `已添加${
        direction === "input" ? "自由输入" : "自由输出"
      }参数“${name}”。`,
    });
  };

  const updateBinding = (
    key: string,
    changes: Partial<
      Pick<
        LaunchBinding,
        | "name"
        | "module"
        | "parameterType"
        | "inputReference"
        | "outputReference"
        | "defaultValue"
        | "unit"
        | "description"
      >
    >,
  ) => {
    const currentBinding = bindings.find(
      (binding) => parameterKey(binding) === key,
    );
    if (
      currentBinding &&
      changes.name !== undefined &&
      bindings.some(
        (binding) =>
          binding !== currentBinding &&
          binding.filePath === currentBinding.filePath &&
          binding.name === changes.name,
      )
    ) {
      setNotice({
        tone: "error",
        text: `同一文件已存在参数“${changes.name}”。`,
      });
      return;
    }
    const nextKey = currentBinding
      ? parameterKey({ ...currentBinding, ...changes })
      : key;
    if (
      currentBinding &&
      isFileBinding(currentBinding) &&
      changes.module !== undefined
    ) {
      const previousModule = currentBinding.module?.trim();
      const nextModule = changes.module.trim();
      setProjectModules((current) => {
        const updated = current
          .map((module) =>
            module.name === previousModule
              ? {
                  ...module,
                  files: module.files.filter(
                    (path) => path !== currentBinding.filePath,
                  ),
                }
              : module,
          )
          .filter((module) => module.files.length > 0);
        if (!nextModule) return updated;
        const existing = updated.find(
          (module) => module.name === nextModule,
        );
        if (existing) {
          return updated.map((module) =>
            module.name === nextModule
              ? {
                  ...module,
                  files: module.files.includes(currentBinding.filePath)
                    ? module.files
                    : [...module.files, currentBinding.filePath],
                }
              : module,
          );
        }
        return [
          ...updated,
          {
            name: nextModule,
            files: [currentBinding.filePath],
            order: updated.length + 1,
          },
        ];
      });
    }
    setBindings((current) =>
      current.map((binding) => {
        if (parameterKey(binding) === key) {
          return { ...binding, ...changes };
        }
        return currentBinding && changes.name !== undefined
          ? {
              ...binding,
              inputReference: remapParameterReference(
                binding.inputReference,
                isFileBinding(currentBinding)
                  ? currentBinding.filePath
                  : FREE_PARAMETER_SCOPE,
                isFileBinding(currentBinding)
                  ? currentBinding.filePath
                  : FREE_PARAMETER_SCOPE,
                currentBinding.name,
                changes.name,
              ),
              outputReference: remapParameterReference(
                binding.outputReference,
                isFileBinding(currentBinding)
                  ? currentBinding.filePath
                  : FREE_PARAMETER_SCOPE,
                isFileBinding(currentBinding)
                  ? currentBinding.filePath
                  : FREE_PARAMETER_SCOPE,
                currentBinding.name,
                changes.name,
              ),
            }
          : binding;
      }),
    );
    setSelectedParameterId((current) =>
      current === key ? nextKey : current,
    );
    setLocatedBindingId((current) =>
      current === key ? nextKey : current,
    );
    setEditingBindingId((current) =>
      current === key ? nextKey : current,
    );
    setOutputs([]);
  };

  const removeBinding = (key: string) => {
    setBindings((current) =>
      current.filter((binding) => parameterKey(binding) !== key),
    );
    const nextSelection = bindings.find(
      (binding) => parameterKey(binding) !== key,
    );
    if (selectedParameterId === key) {
      setSelectedParameterId(
        nextSelection ? parameterKey(nextSelection) : null,
      );
    }
    if (locatedBindingId === key) {
      setLocatedBindingId(
        nextSelection ? parameterKey(nextSelection) : null,
      );
    }
    setOutputs([]);
  };

  const locateBinding = (binding: LaunchBinding) => {
    const key = parameterKey(binding);
    setSelectedParameterId(key);
    setLocatedBindingId(key);
    setInspectorTab("parameter");
    if (isFreeBinding(binding)) {
      setLeftSidebarTab("parameters");
      setNotice({
        tone: "neutral",
        text: `自由参数“${binding.name}”不关联文件，可直接在参数属性中赋值。`,
      });
      return;
    }
    const file = files.find(
      (candidate) => candidate.path === binding.filePath,
    );
    if (!file) {
      setNotice({ tone: "error", text: "绑定文件已不存在。" });
      return;
    }
    setActiveFilePath(file.path);
    if (binding.locatorInvalid) {
      setNotice({
        tone: "error",
        text: `参数“${binding.name}”的定位已失效，请点击“修改定位”重新设置。`,
      });
      return;
    }
    try {
      const resolved = resolveLaunchBinding(
        file.content,
        binding.locator,
      );
      setLeftSidebarTab("parameters");
      setInspectorTab("parameter");
      setPendingRange({
        filePath: file.path,
        range: { start: resolved.start, end: resolved.end },
      });
    } catch (error) {
      setNotice({ tone: "error", text: errorMessage(error) });
    }
  };

  const beginEditLocator = (binding: LaunchBinding) => {
    if (isFreeBinding(binding)) {
      setSelectedParameterId(parameterKey(binding));
      setLocatedBindingId(parameterKey(binding));
      setInspectorTab("parameter");
      setNotice({
        tone: "neutral",
        text: `自由参数“${binding.name}”没有文件定位规则。`,
      });
      return;
    }
    const editorState = locatorEditorState(binding.locator);
    const key = parameterKey(binding);
    setEditingBindingId(key);
    setLocatorMode(editorState.mode);
    setLocatorModeValues(editorState.values);
    setSelection({ start: 0, end: 0 });
    setLeftSidebarTab("parameters");
    setInspectorTab("parameter");
    const file = filesByPath.get(binding.filePath);
    if (!file) {
      setNotice({ tone: "error", text: "绑定文件已不存在。" });
      return;
    }
    setActiveFilePath(file.path);
    setLocatedBindingId(key);
    setSelectedParameterId(key);
    if (binding.locatorInvalid) {
      setNotice({
        tone: "neutral",
        text: `正在重新设置“${binding.name}”：请在编辑器拖选新内容，然后应用定位。`,
      });
      return;
    }
    try {
      const resolved = resolveLaunchBinding(file.content, binding.locator);
      setPendingRange({
        filePath: file.path,
        range: { start: resolved.start, end: resolved.end },
        select: false,
      });
      setNotice({
        tone: "neutral",
        text: `正在修改“${binding.name}”：请在编辑器拖选新内容，然后应用定位。`,
      });
    } catch (error) {
      setNotice({ tone: "error", text: errorMessage(error) });
    }
  };

  const cancelLocatorEdit = () => {
    setEditingBindingId(null);
    setLocatorMode("auto");
  };

  const applyLocatorEdit = () => {
    if (!editingBindingId) return;
    const binding = bindings.find(
      (candidate) => parameterKey(candidate) === editingBindingId,
    );
    const file = binding && isFileBinding(binding)
      ? filesByPath.get(binding.filePath)
      : null;
    if (!binding || !isFileBinding(binding) || !file) {
      setNotice({ tone: "error", text: "待修改参数或文件已不存在。" });
      return;
    }
    try {
      const locator = createLocatorForMode(
        locatorMode,
        locatorModeValues,
        { content: file.content, selection },
      );
      const resolved = resolveLaunchBinding(file.content, locator);
      setBindings((current) =>
        current.map((candidate) =>
          isFileBinding(candidate) &&
          parameterKey(candidate) === parameterKey(binding)
            ? updateFileBindingLocator(candidate, locator, resolved.value)
            : candidate,
        ),
      );
      setOutputs([]);
      setEditingBindingId(null);
      const key = parameterKey(binding);
      setLocatedBindingId(key);
      setSelectedParameterId(key);
      setInspectorTab("parameter");
      scrollParameterRow(key);
      setNotice({
        tone: "success",
        text: `已更新参数“${binding.name}”的定位。`,
      });
    } catch (error) {
      setNotice({ tone: "error", text: errorMessage(error) });
    }
  };

  const handleEditorDoubleClick = (position: number) => {
    if (!activeFile) return;
    const candidate = activeBindings
      .flatMap((binding) => {
        if (binding.locatorInvalid) return [];
        try {
          const resolved = resolveLaunchBinding(
            activeFile.content,
            binding.locator,
          );
          if (
            position < resolved.start ||
            position > resolved.end
          ) {
            return [];
          }
          return [
            {
              binding,
              length: resolved.end - resolved.start,
            },
          ];
        } catch {
          return [];
        }
      })
      .sort((first, second) => first.length - second.length)[0]?.binding;
    if (!candidate) return;
    setParameterQuery("");
    setParameterDirection("all");
    const candidateKey = parameterKey(candidate);
    setLocatedBindingId(candidateKey);
    setSelectedParameterId(candidateKey);
    setLeftSidebarTab("parameters");
    setInspectorTab("parameter");
    scrollParameterRow(candidateKey);
  };

  const runProgram = async (
    runtimeOverrides: ProjectInputOverride[] = [],
  ) => {
    if (!desktopApi) {
      setNotice({
        tone: "neutral",
        text: "Electron 桌面接口不可用，请重新启动客户端。",
      });
      return;
    }
    if (!program.trim()) {
      setNotice({ tone: "error", text: "请先填写程序路径。" });
      return;
    }
    const controller = new AbortController();
    runAbortControllerRef.current = controller;
    let runLockToken: string | null = null;
    try {
      const saved = await saveProjectFolder("auto");
      if (!saved) return;
      runLockToken = await desktopApi.acquireRunLock(saved.path);
      const runWorkspace = await desktopApi.createRunWorkspace(saved.path);
      const runtimeProject = parseProjectFolder(
        {
          ...saved.payload,
          folderPath: runWorkspace.path,
        },
        {
          mode: "run",
          softwareDirectory: runWorkspace.softwareDirectory,
        },
      );
      const defaultOverrides: ProjectInputOverride[] = runtimeProject.bindings
        .filter(
          (binding) =>
            binding.direction === "input" &&
            !binding.inputReference,
        )
        .map((binding) => ({
          fileName: isFreeBinding(binding)
            ? FREE_PARAMETER_SCOPE
            : parameterFileName(binding.filePath),
          parameterName: binding.name,
          value: binding.defaultValue,
        }));
      const overrides = mergeInputOverrides(
        defaultOverrides,
        runtimeOverrides,
      );
      const separator = runWorkspace.path.includes("\\") ? "\\" : "/";
      const beforePath = `${runWorkspace.path}${separator}parameter-values-before.json`;
      const afterPath = `${runWorkspace.path}${separator}parameter-values-after.json`;

      setLayout((current) =>
        current.dockCollapsed
          ? { ...current, dockCollapsed: false }
          : current,
      );
      setIsRunning(true);
      setRuntimeResult(null);
      setRuntimeInputs([]);
      setRunPath(runWorkspace.path);
      setRunReportPath(null);
      setRunDialogOpen(true);
      setNotice({ tone: "neutral", text: "正在准备运行工作区..." });
      const result = await executeProjectWithOverrides({
        snapshot: {
          program: runtimeProject.launch.program,
          arguments: runtimeProject.launch.arguments,
          workingDirectory: runtimeProject.launch.workingDirectory,
          launchMode: runtimeProject.launch.mode,
          environment: runtimeProject.launch.environment,
          timeoutMs: runtimeProject.launch.timeoutMs,
          files: runtimeProject.files,
          bindings: runtimeProject.bindings,
          outputs: runtimeProject.outputs,
        },
        overrides,
        projectDirectory: runWorkspace.path,
        softwareDirectory: runWorkspace.softwareDirectory,
        signal: controller.signal,
        onBeforeRun: async ({ inputs, outputs }) => {
          const beforeReport = buildRunParameterBeforeReport({
            bindings: runtimeProject.bindings,
            inputsBefore: inputs,
            outputsBefore: outputs,
            runPath: runWorkspace.path,
            capturedAt: new Date().toISOString(),
          });
          await desktopApi.writeFiles([
            {
              path: beforePath,
              content: `${JSON.stringify(beforeReport, null, 2)}\n`,
            },
          ]);
          setNotice({
            tone: "neutral",
            text: "程序已启动，正在等待退出...",
          });
        },
        adapter: createDesktopExecutionAdapter(desktopApi, {
          writableRoot: runWorkspace.path,
        }),
      });
      setRuntimeResult(result.runtime);
      setRuntimeInputs(result.inputs);
      setOutputs(result.outputs);
      setOutputContracts(result.outputContracts);
      const runtimeInputValues = new Map(
        result.inputs.map((input) => [
          input.parameterKey,
          input.effectiveValue,
        ]),
      );
      const runtimeOutputValues = new Map(
        result.outputs
          .filter((output) => output.value !== null)
          .map((output) => [output.parameterKey, output.value as string]),
      );
      setBindings((current) =>
        current.map((binding) => {
          const key = parameterKey(binding);
          const nextValue =
            binding.direction === "input"
              ? runtimeInputValues.get(key)
              : runtimeOutputValues.get(key);
          return nextValue === undefined
            ? binding
            : { ...binding, value: nextValue };
        }),
      );

      let afterReportError: unknown = null;
      try {
        const afterReport = buildRunParameterAfterReport({
          bindings: runtimeProject.bindings,
          inputsBefore: result.inputs,
          outputsAfter: result.outputs,
          runtime: result.runtime,
          outputContracts: result.outputContracts,
          outputStatus: result.outputStatus,
          runPath: runWorkspace.path,
          capturedAt: new Date().toISOString(),
        });
        await desktopApi.writeFiles([
          {
            path: afterPath,
            content: `${JSON.stringify(afterReport, null, 2)}\n`,
          },
        ]);
        setRunReportPath(afterPath);
      } catch (error) {
        afterReportError = error;
      }

      if (result.runtime.status !== "completed") {
        const reportError =
          afterReportError === null
            ? ""
            : `；运行后参数记录写入失败：${errorMessage(afterReportError)}`;
        setNotice({
          tone: "error",
          text: result.runtime.error
            ? `${
                result.runtime.status === "failed"
                  ? "程序运行失败："
                  : ""
              }${result.runtime.error}${reportError}`
            : `程序退出码：${result.runtime.exitCode ?? "unknown"}${reportError}`,
        });
        return;
      }
      if (result.outputStatus === "failed") {
        const contractMessages = result.outputContracts
          .filter(
            (contract) =>
              contract.status !== "found" &&
              contract.status !== "missingOptional",
          )
          .map((contract) => contract.message)
          .filter(Boolean);
        const failedOutputs = result.outputs
          .filter((output) => output.error)
          .map((output) => `${output.name}：${output.error}`);
        setNotice({
          tone: "error",
          text: `程序已完成，但输出契约失败：${
            [...contractMessages, ...failedOutputs].join("；") ||
            "输出参数提取失败。"
          }`,
        });
        return;
      }
      if (afterReportError !== null) {
        setNotice({
          tone: "error",
          text: `程序已结束，但运行后参数记录写入失败：${errorMessage(afterReportError)}`,
        });
        return;
      }

      const failed = result.outputs.filter((output) => output.error);
      setNotice({
        tone: failed.length > 0 ? "neutral" : "success",
        text:
          failed.length > 0
            ? `程序已完成；提取 ${result.outputs.length - failed.length} 个输出，${failed.length} 个失败。`
            : `程序已完成，已从运行工作区提取 ${result.outputs.length} 个输出参数：${runWorkspace.path}`,
      });
    } catch (error) {
      setNotice({ tone: "error", text: errorMessage(error) });
    } finally {
      if (runLockToken) {
        try {
          await desktopApi.releaseRunLock(runLockToken);
        } catch (error) {
          setNotice({
            tone: "error",
            text: `释放工程运行锁失败：${errorMessage(error)}`,
          });
        }
      }
      if (runAbortControllerRef.current === controller) {
        runAbortControllerRef.current = null;
      }
      setIsRunning(false);
    }
  };

  const cancelRunProgram = () => {
    const controller = runAbortControllerRef.current;
    if (!controller || controller.signal.aborted) return;
    controller.abort();
    setNotice({ tone: "neutral", text: "正在取消程序运行..." });
  };

  const openRunParameters = () => {
    if (isRunning) return;
    setRunDialogOpen(true);
    setRunPath(null);
    setRunReportPath(null);
    setRuntimeResult(null);
    setRuntimeInputs([]);
    setOutputs([]);
    setOutputContracts([]);
  };

  const copyCommand = async () => {
    if (!commandPreview || commandPreview.startsWith("参数错误")) {
      setNotice({ tone: "error", text: "请先配置有效的程序和参数。" });
      return;
    }
    try {
      await navigator.clipboard.writeText(commandPreview);
      setNotice({ tone: "success", text: "启动命令已复制到剪贴板。" });
    } catch {
      setNotice({
        tone: "error",
        text: "剪贴板访问失败，请手动选择命令复制。",
      });
    }
  };

  const handleFileInput = (
    event: ChangeEvent<HTMLInputElement>,
  ) => {
    const input = event.currentTarget;
    void importFiles(input.files).finally(() => {
      input.value = "";
    });
  };

  const updateLocatorValue = <K extends keyof LocatorModeValues>(
    key: K,
    value: LocatorModeValues[K],
  ) => {
    setLocatorModeValues((current) => ({
      ...current,
      [key]: value,
    }));
  };

  const requestOpenProject = () => {
    if (isDirty) {
      setPendingProjectAction("open");
      return;
    }
    void openProjectFolder();
  };

  const cancelPendingProjectAction = () => {
    setPendingProjectAction(null);
  };

  const confirmPendingProjectAction = () => {
    const action = pendingProjectAction;
    setPendingProjectAction(null);
    if (action === "new") {
      startNewProject();
    } else if (action === "open") {
      void openProjectFolder();
    } else if (action === "awc") {
      void openAwcProject();
    } else if (action === "package") {
      void importProjectPackage();
    }
  };

  const changeTheme = (preference: ThemePreference) => {
    setThemePreference(preference);
    themeMenuRef.current?.removeAttribute("open");
  };

  useEffect(() => {
    const handleShortcut = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey)) return;
      const key = event.key.toLowerCase();
      if (key === "n" && !event.shiftKey) {
        event.preventDefault();
        requestNewProject();
        return;
      }
      if (key === "o") {
        event.preventDefault();
        if (event.shiftKey) {
          requestOpenProject();
        } else {
          void openFiles();
        }
        return;
      }
      if (key === "s") {
        event.preventDefault();
        void saveProjectFolder(event.shiftKey ? "saveAs" : "auto");
        return;
      }
      if (key === "enter") {
        event.preventDefault();
        if (event.shiftKey) {
          openRunParameters();
        } else if (
          !(event.target instanceof HTMLElement) ||
          !event.target.closest(".cm-editor")
        ) {
          addBinding("input");
        }
      }
    };
    window.addEventListener("keydown", handleShortcut);
    return () => window.removeEventListener("keydown", handleShortcut);
  });


  return {
    layout, setLayout, beginResize, resizeWithKeyboard, themePreference, resolvedTheme, themeMenuRef, changeTheme, files, projectName, setProjectName, projectPath, activeFilePath, setActiveFilePath, selection, setSelection, bindings, program, setProgram, argumentText, setArgumentText, workingDirectory, setWorkingDirectory, timeoutMs, setTimeoutMs, launchMode, setLaunchMode, locatorMode, setLocatorMode, editingBindingId, locatorModeValues, parameterQuery, setParameterQuery, parameterDirection, setParameterDirection, collapsedTreeKeys, setCollapsedTreeKeys, locatedBindingId, selectedParameterId, notice, setNotice, isRunning, runtimeResult, runtimeInputs, outputs, outputContracts, projectOutputs, setProjectOutputs, awcImportReport, setAwcImportReport, runDialogOpen, setRunDialogOpen, runPath, runReportPath, editorContextMenu, setEditorContextMenu, leftSidebarTab, setLeftSidebarTab, inspectorTab, setInspectorTab, inspectorDrawerOpen, setInspectorDrawerOpen, pendingProjectAction, fileInputRef, editorRef, editorContextMenuRef, isDirty, activeFile, selectedText, editorContextText, outputsByParameterKey, editingBinding, visibleBindings, parameterFileGroups, selectedParameter, commandPreview, selectedBinding, editorHighlightRanges, updateFile, openFiles, loadFa1Example, saveProjectFolder, restoreProjectBackup, requestNewProject, requestOpenProject, requestImportAwc, requestImportProjectPackage, exportProjectPackage, exportDiagnostics, cancelPendingProjectAction, confirmPendingProjectAction, removeFile, moveFile, addBinding, handleEditorContextMenu, addFreeParameter, updateBinding, removeBinding, locateBinding, beginEditLocator, cancelLocatorEdit, applyLocatorEdit, handleEditorDoubleClick, runProgram, cancelRunProgram, openRunParameters, copyCommand, handleFileInput, updateLocatorValue, openProjectFolder,
  };
}
