import type { AwcConversionReport } from "../../lib/awcProject";

interface AwcImportReportDialogProps {
  report: AwcConversionReport;
  onClose: () => void;
}

export function AwcImportReportDialog({
  report,
  onClose,
}: AwcImportReportDialogProps) {
  return (
    <div className="dialog-backdrop">
      <section
        aria-labelledby="awc-report-title"
        aria-modal="true"
        className="confirm-dialog awc-report-dialog"
        role="dialog"
      >
        <header className="awc-report-header">
          <div>
            <h2 id="awc-report-title">AWC 导入报告</h2>
            <p>{report.archiveName}</p>
          </div>
          <button
            aria-label="关闭 AWC 导入报告"
            className="is-secondary"
            onClick={onClose}
            type="button"
          >
            关闭
          </button>
        </header>

        <dl className="awc-report-summary">
          <div>
            <dt>已转换文件</dt>
            <dd>{report.summary.convertedFiles}</dd>
          </div>
          <div>
            <dt>已转换参数</dt>
            <dd>{report.summary.convertedParameters}</dd>
          </div>
          <div>
            <dt>路径改写</dt>
            <dd>{report.summary.rewrittenPaths}</dd>
          </div>
          <div>
            <dt>忽略条目</dt>
            <dd>{report.summary.ignoredEntries}</dd>
          </div>
          <div>
            <dt>警告</dt>
            <dd>{report.summary.warnings}</dd>
          </div>
        </dl>

        <section className="awc-report-section">
          <h3>警告</h3>
          {report.warnings.length === 0 ? (
            <p className="awc-report-empty">没有转换警告。</p>
          ) : (
            <ul>
              {report.warnings.map((warning, index) => (
                <li key={`${warning.code}:${index}`}>
                  <code>{warning.code}</code>
                  <span>{warning.message}</span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="awc-report-section">
          <h3>忽略条目</h3>
          {report.ignoredEntries.length === 0 ? (
            <p className="awc-report-empty">没有被忽略的压缩包条目。</p>
          ) : (
            <ul>
              {report.ignoredEntries.map((entry, index) => (
                <li key={`${entry.archivePath}:${index}`}>
                  <code>{entry.reason}</code>
                  <span title={entry.detail}>
                    {entry.archivePath}：{entry.detail}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="awc-report-section">
          <h3>路径改写</h3>
          {report.pathRewrites.length === 0 ? (
            <p className="awc-report-empty">没有路径改写。</p>
          ) : (
            <ul className="awc-report-rewrites">
              {report.pathRewrites.map((rewrite, index) => (
                <li key={`${rewrite.location}:${index}`}>
                  <strong>{rewrite.location}</strong>
                  <code>{rewrite.before}</code>
                  <span>→</span>
                  <code>{rewrite.after}</code>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="awc-report-section">
          <h3>已转换文件</h3>
          <ul>
            {report.convertedFiles.map((file) => (
              <li key={`${file.archivePath}:${file.projectPath}`}>
                <span>{file.archivePath}</span>
                <span>→</span>
                <code>{file.projectPath}</code>
              </li>
            ))}
          </ul>
        </section>
      </section>
    </div>
  );
}
