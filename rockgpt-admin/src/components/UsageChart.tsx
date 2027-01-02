import React from "react";

interface Point {
  date: string;
  requests: number;
  errors: number;
  tokens: number;
  costUsd: number;
}

export const UsageChart: React.FC<{ series: Point[] }> = ({ series }) => {
  if (!series.length) {
    return (
      <div style={{ padding: "36px 12px", textAlign: "center", color: "var(--muted)", fontSize: 13 }}>
        No request telemetry recorded yet in the last 14 days.
      </div>
    );
  }

  const maxReq = Math.max(1, ...series.map((d) => d.requests));
  const width = 640;
  const height = 170;
  const padX = 12;
  const padY = 14;
  const slotW = (width - padX * 2) / series.length;
  const barW = Math.max(6, Math.min(28, slotW * 0.62));

  return (
    <div>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        style={{ width: "100%", height: "auto", display: "block" }}
        role="img"
        aria-label="14-day request and error activity chart"
      >
        <line
          x1={padX}
          y1={height - padY}
          x2={width - padX}
          y2={height - padY}
          stroke="var(--line-strong)"
          strokeWidth="1"
        />
        {series.map((d, idx) => {
          const barH = Math.max(2, ((d.requests / maxReq) * (height - padY * 2)));
          const x = padX + idx * slotW + (slotW - barW) / 2;
          const y = height - padY - barH;
          const errH =
            d.errors > 0
              ? Math.max(2, (d.errors / maxReq) * (height - padY * 2))
              : 0;
          return (
            <g key={d.date}>
              <title>
                {`${d.date}: ${d.requests} reqs, ${d.errors} errs, ${d.tokens.toLocaleString()} tokens, $${d.costUsd.toFixed(4)}`}
              </title>
              <rect
                x={x}
                y={y}
                width={barW}
                height={barH}
                rx={3}
                fill="var(--text)"
                opacity={0.82}
              />
              {errH > 0 && (
                <rect
                  x={x}
                  y={height - padY - errH}
                  width={barW}
                  height={errH}
                  rx={2}
                  fill="var(--status-err)"
                />
              )}
            </g>
          );
        })}
      </svg>
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          fontSize: 11.5,
          color: "var(--muted)",
          marginTop: 6,
        }}
      >
        <span>{series[0]?.date}</span>
        <span>Hover bars for daily tokens & cost</span>
        <span>{series[series.length - 1]?.date}</span>
      </div>
    </div>
  );
};
