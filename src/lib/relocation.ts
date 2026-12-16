import {
  isFileBinding,
  parameterKey,
  resolveLaunchBinding,
  type FileLaunchBinding,
  type LaunchBinding,
  type LaunchLocator,
} from "./launcher.ts";
import type { SourceTextChange as LocatorSourceTextChange } from "./locators/model.ts";
import { locatorStrategyForKind } from "./locators/registry.ts";
import {
  createRelocationContext,
  mapPositionThroughChanges,
} from "./locators/shared.ts";

export type SourceTextChange = LocatorSourceTextChange;

export interface SourceEditorChange {
  value: string;
  changes: SourceTextChange[];
}

export interface RelocationResult {
  bindings: LaunchBinding[];
  invalidatedParameterKeys: string[];
}

export function updateFileBindingLocator(
  binding: FileLaunchBinding,
  locator: LaunchLocator,
  resolvedValue: string,
): FileLaunchBinding {
  return {
    ...binding,
    locator,
    locatorInvalid: undefined,
    locatorInvalidAnchor: undefined,
    defaultValue: resolvedValue,
  };
}

function changeTouchesRange(
  change: SourceTextChange,
  start: number,
  end: number,
): boolean {
  if (change.from === change.to) {
    return change.from >= start && change.from <= end;
  }
  return change.from < end && change.to > start;
}

function deletesRange(
  change: SourceTextChange,
  start: number,
  end: number,
): boolean {
  return (
    start < end &&
    change.insert.length === 0 &&
    change.from <= start &&
    change.to >= end
  );
}

function invalidBinding(
  binding: FileLaunchBinding,
  anchor: number | undefined,
  locator = binding.locator,
): LaunchBinding {
  return {
    ...binding,
    locator,
    locatorInvalid: true,
    locatorInvalidAnchor: anchor,
  };
}

export function relocateBindingsAfterEdit(
  filePath: string,
  previousContent: string,
  nextContent: string,
  changes: SourceTextChange[],
  bindings: LaunchBinding[],
): RelocationResult {
  const invalidatedParameterKeys: string[] = [];
  const relocationContext = createRelocationContext(
    previousContent,
    changes,
  );
  const restorationContext = createRelocationContext(
    previousContent,
    changes,
    { restoring: true },
  );
  const mapLocatorRows = (
    locator: LaunchLocator,
    context = relocationContext,
  ): LaunchLocator | null =>
    locatorStrategyForKind(locator.kind).relocate(
      context,
      locator,
    );
  const relocated = bindings.map((binding) => {
    if (!isFileBinding(binding) || binding.filePath !== filePath) {
      return binding;
    }

    if (binding.locatorInvalid) {
      const anchor = binding.locatorInvalidAnchor;
      if (anchor === undefined) return binding;
      const nextAnchor = mapPositionThroughChanges(anchor, changes);
      const canRestore =
        changes.some(
          (change) =>
            change.from <= anchor &&
            change.to >= anchor &&
            change.insert.length > 0,
        );
      if (!canRestore) {
        return {
          ...binding,
          locatorInvalidAnchor: nextAnchor,
        };
      }
      const locator = mapLocatorRows(
        binding.locator,
        restorationContext,
      );
      if (!locator) {
        return {
          ...binding,
          locatorInvalidAnchor: nextAnchor,
        };
      }
      try {
        const resolved = resolveLaunchBinding(nextContent, locator);
        const {
          locatorInvalid: _locatorInvalid,
          locatorInvalidAnchor: _locatorInvalidAnchor,
          ...restored
        } = binding;
        void _locatorInvalid;
        void _locatorInvalidAnchor;
        return {
          ...restored,
          locator,
          defaultValue: resolved.value,
        };
      } catch {
        return {
          ...binding,
          locatorInvalidAnchor: nextAnchor,
        };
      }
    }

    let previousRange;
    try {
      previousRange = resolveLaunchBinding(
        previousContent,
        binding.locator,
      );
    } catch {
      const locator = mapLocatorRows(binding.locator);
      if (locator) {
        try {
          resolveLaunchBinding(nextContent, locator);
          return { ...binding, locator };
        } catch {
          // The binding was not resolvable before this edit either.
        }
      }
      return binding;
    }

    const invalidAnchor = mapPositionThroughChanges(
      previousRange.start,
      changes,
    );
    const locator = mapLocatorRows(binding.locator);
    if (!locator) {
      invalidatedParameterKeys.push(parameterKey(binding));
      return invalidBinding(binding, invalidAnchor);
    }

    let resolved;
    try {
      resolved = resolveLaunchBinding(nextContent, locator);
    } catch {
      invalidatedParameterKeys.push(parameterKey(binding));
      return invalidBinding(binding, invalidAnchor, locator);
    }

    const targetDeleted = changes.some((change) =>
      deletesRange(
        change,
        previousRange.start,
        previousRange.end,
      ),
    );
    const targetEdited = changes.some((change) =>
      changeTouchesRange(
        change,
        previousRange.start,
        previousRange.end,
      ),
    );
    if (
      targetDeleted ||
      (previousRange.end > previousRange.start &&
        resolved.end <= resolved.start)
    ) {
      invalidatedParameterKeys.push(parameterKey(binding));
      return invalidBinding(binding, invalidAnchor, locator);
    }

    return {
      ...binding,
      locator,
      defaultValue: targetEdited
        ? resolved.value
        : binding.defaultValue,
    };
  });

  return { bindings: relocated, invalidatedParameterKeys };
}
