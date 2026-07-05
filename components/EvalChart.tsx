"use client";

import {
  CategoryScale,
  Chart as ChartJS,
  Legend,
  LinearScale,
  LineElement,
  PointElement,
  Tooltip,
} from "chart.js";
import { Line } from "react-chartjs-2";

ChartJS.register(CategoryScale, LinearScale, PointElement, LineElement, Tooltip, Legend);

export interface DailyMetric {
  day: string;
  faithfulness: number | null;
  context_precision: number | null;
  answer_relevancy: number | null;
  eval_count: number;
}

export default function EvalChart({ daily }: { daily: DailyMetric[] }) {
  const data = {
    labels: daily.map((d) => d.day),
    datasets: [
      {
        label: "Faithfulness",
        data: daily.map((d) => d.faithfulness),
        borderColor: "#4493f8",
        backgroundColor: "rgba(68,147,248,0.2)",
        tension: 0.25,
      },
      {
        label: "Context precision",
        data: daily.map((d) => d.context_precision),
        borderColor: "#3fb950",
        backgroundColor: "rgba(63,185,80,0.2)",
        tension: 0.25,
      },
      {
        label: "Answer relevancy",
        data: daily.map((d) => d.answer_relevancy),
        borderColor: "#d29922",
        backgroundColor: "rgba(210,153,34,0.2)",
        tension: 0.25,
      },
    ],
  };

  return (
    <Line
      data={data}
      options={{
        responsive: true,
        scales: {
          y: { min: 0, max: 1, grid: { color: "#30363d" }, ticks: { color: "#8b949e" } },
          x: { grid: { color: "#30363d" }, ticks: { color: "#8b949e" } },
        },
        plugins: {
          legend: { labels: { color: "#e6edf3" } },
        },
      }}
    />
  );
}
