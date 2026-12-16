import {
  useEffect,
  useRef,
  type RefObject,
} from "react";
import type { ThemePreference } from "../../lib/theme";
import {
  AddIcon,
  FileIcon,
  FolderIcon,
  MonitorIcon,
  MoonIcon,
  PanelIcon,
  PlayIcon,
  SaveIcon,
  SunIcon,
} from "./ProgramIcons";

interface ProgramToolbarProps {
  commandValid: boolean;
  isDirty: boolean;
  isDockCollapsed: boolean;
  isInspectorVisible: boolean;
  isLeftCollapsed: boolean;
  isRunning: boolean;
  projectName: string;
  projectPath: string | null;
  themeMenuRef: RefObject<HTMLDetailsElement | null>;
  themePreference: ThemePreference;
  onChangeProjectName: (value: string) => void;
  onChangeTheme: (preference: ThemePreference) => void;
  onNewProject: () => void;
  onOpenProject: () => void;
  onImportAwc: () => void;
  onImportProjectPackage: () => void;
  onExportProjectPackage: () => void;
  onExportDiagnostics: () => void;
  onLoadExample: () => void;
  onRun: () => void;
  onSave: () => void;
  onSaveAs: () => void;
  onRestoreBackup: () => void;
  onResetLayout: () => void;
  onToggleDock: () => void;
  onToggleInspector: () => void;
  onToggleLeft: () => void;
}

export function ProgramToolbar({
  commandValid,
  isDirty,
  isDockCollapsed,
  isInspectorVisible,
  isLeftCollapsed,
  isRunning,
  projectName,
  projectPath,
  themeMenuRef,
  themePreference,
  onChangeProjectName,
  onChangeTheme,
  onNewProject,
  onOpenProject,
  onImportAwc,
  onImportProjectPackage,
  onExportProjectPackage,
  onExportDiagnostics,
  onLoadExample,
  onRun,
  onSave,
  onSaveAs,
  onRestoreBackup,
  onResetLayout,
  onToggleDock,
  onToggleInspector,
  onToggleLeft,
}: ProgramToolbarProps) {
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const closeMenus = (event: PointerEvent) => {
      if (
        event.target instanceof Node &&
        menuRef.current?.contains(event.target)
      ) {
        return;
      }
      menuRef.current
        ?.querySelectorAll<HTMLDetailsElement>("details[open]")
        .forEach((menu) => menu.removeAttribute("open"));
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      menuRef.current
        ?.querySelectorAll<HTMLDetailsElement>("details[open]")
        .forEach((menu) => menu.removeAttribute("open"));
    };
    window.addEventListener("pointerdown", closeMenus);
    window.addEventListener("keydown", closeOnEscape);
    return () => {
      window.removeEventListener("pointerdown", closeMenus);
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, []);

  const runMenuAction = (action: () => void) => {
    menuRef.current
      ?.querySelectorAll<HTMLDetailsElement>("details[open]")
      .forEach((menu) => menu.removeAttribute("open"));
    action();
  };

  const closeOtherMenus = (current: HTMLDetailsElement) => {
    menuRef.current
      ?.querySelectorAll<HTMLDetailsElement>("details[open]")
      .forEach((menu) => {
        if (menu !== current) menu.removeAttribute("open");
      });
  };

  return (
    <header className="runner-topbar" aria-label="应用工具栏">
      <div className="app-brand-block">
        <span className="app-brand-mark" aria-hidden="true">
          PS
        </span>
        <div className="app-brand-copy">
          <strong>Program Studio</strong>
          <span>本机程序工作台</span>
        </div>
      </div>
      <div className="runner-project-title">
        <div className="project-title-line">
          <input
            aria-label="工程名称"
            onChange={(event) => onChangeProjectName(event.target.value)}
            value={projectName}
          />
          {isDirty && (
            <span
              aria-label="有未保存的更改"
              className="dirty-indicator"
              title="有未保存的更改"
            />
          )}
        </div>
        <span className="runner-project-path" title={projectPath ?? ""}>
          {projectPath ?? "尚未保存到工程目录"}
        </span>
      </div>
      <div className="runner-project-actions" ref={menuRef}>
        <button
          aria-label="保存工程"
          onClick={onSave}
          title="保存工程目录并更新已修改的原文件"
          type="button"
        >
          <SaveIcon />
          <span>保存</span>
        </button>
        <details
          className="runner-menu project-menu"
          onToggle={(event) => {
            if (event.currentTarget.open) {
              closeOtherMenus(event.currentTarget);
            }
          }}
        >
          <summary aria-label="工程菜单" title="工程操作">
            <FolderIcon />
            <span>工程</span>
          </summary>
          <div
            className="runner-menu-popover project-menu-popover"
            role="menu"
          >
            <button
              onClick={() => runMenuAction(onNewProject)}
              role="menuitem"
              type="button"
            >
              <AddIcon />
              新建工程
            </button>
            <button
              onClick={() => runMenuAction(onOpenProject)}
              role="menuitem"
              type="button"
            >
              <FolderIcon />
              打开工程
            </button>
            <button
              onClick={() => runMenuAction(onLoadExample)}
              role="menuitem"
              type="button"
            >
              <FileIcon />
              打开默认测试工程
            </button>
            <div className="runner-menu-separator" role="separator" />
            <button
              onClick={() => runMenuAction(onImportProjectPackage)}
              role="menuitem"
              type="button"
            >
              <FileIcon />
              导入工程包
            </button>
            <button
              onClick={() => runMenuAction(onImportAwc)}
              role="menuitem"
              type="button"
            >
              <FileIcon />
              导入 AWC
            </button>
            <button
              onClick={() => runMenuAction(onExportProjectPackage)}
              role="menuitem"
              type="button"
            >
              <SaveIcon />
              导出工程包
            </button>
            <div className="runner-menu-separator" role="separator" />
            <button
              onClick={() => runMenuAction(onSaveAs)}
              role="menuitem"
              type="button"
            >
              <SaveIcon />
              另存为
            </button>
            <div className="runner-menu-separator" role="separator" />
            <button
              disabled={!projectPath || isRunning}
              onClick={() => runMenuAction(onRestoreBackup)}
              role="menuitem"
              title="用上一版本备份替换当前工程目录"
              type="button"
            >
              <SaveIcon />
              恢复上一版本备份
            </button>
          </div>
        </details>
        <details
          className="runner-menu view-menu"
          onToggle={(event) => {
            if (event.currentTarget.open) {
              closeOtherMenus(event.currentTarget);
            }
          }}
          ref={themeMenuRef}
        >
          <summary aria-label="视图菜单" title="视图与主题">
            <PanelIcon />
            <span>视图</span>
          </summary>
          <div className="runner-menu-popover view-menu-popover" role="menu">
            <button
              aria-checked={!isLeftCollapsed}
              onClick={() => runMenuAction(onToggleLeft)}
              role="menuitemcheckbox"
              type="button"
            >
              <PanelIcon />
              文件面板
            </button>
            <button
              aria-checked={isInspectorVisible}
              className="inspector-toggle"
              onClick={() => runMenuAction(onToggleInspector)}
              role="menuitemcheckbox"
              type="button"
            >
              <PanelIcon />
              检查器
            </button>
            <button
              aria-checked={!isDockCollapsed}
              onClick={() => runMenuAction(onToggleDock)}
              role="menuitemcheckbox"
              type="button"
            >
              <PanelIcon />
              运行输出
            </button>
            <button
              onClick={() => runMenuAction(onResetLayout)}
              role="menuitem"
              type="button"
            >
              <PanelIcon />
              恢复默认布局
            </button>
            <div className="runner-menu-separator" role="separator" />
            <span className="runner-menu-label">主题</span>
            <button
              aria-checked={themePreference === "system"}
              onClick={() => runMenuAction(() => onChangeTheme("system"))}
              role="menuitemradio"
              type="button"
            >
              <MonitorIcon />
              跟随系统
            </button>
            <button
              aria-checked={themePreference === "light"}
              onClick={() => runMenuAction(() => onChangeTheme("light"))}
              role="menuitemradio"
              type="button"
            >
              <SunIcon />
              亮色
            </button>
            <button
              aria-checked={themePreference === "dark"}
              onClick={() => runMenuAction(() => onChangeTheme("dark"))}
              role="menuitemradio"
              type="button"
            >
              <MoonIcon />
              暗色
            </button>
            <div className="runner-menu-separator" role="separator" />
            <button
              onClick={() => runMenuAction(onExportDiagnostics)}
              role="menuitem"
              type="button"
            >
              <FileIcon />
              导出诊断信息
            </button>
          </div>
        </details>
        <button
          className="toolbar-run-button"
          disabled={isRunning || !commandValid}
          onClick={onRun}
          title="运行程序"
          type="button"
        >
          <PlayIcon />
          <span>{isRunning ? "运行中…" : "运行程序"}</span>
        </button>
      </div>
    </header>
  );
}
