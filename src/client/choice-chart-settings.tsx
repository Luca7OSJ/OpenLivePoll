import { IconAlignLeft, IconChartBar, IconChartDonut, IconChartPie, IconDots } from "@tabler/icons-react";
import { choiceCharts, type ChoiceResultSettings } from "../shared/model";
import { choiceChartLabels } from "./choice-results";

const chartIcons = { bars: IconAlignLeft, columns: IconChartBar, pie: IconChartPie, donut: IconChartDonut, dots: IconDots };

export function ChoiceChartSettings({ settings, change, disabled }: {
  settings: ChoiceResultSettings; change: (changes: ChoiceResultSettings) => void; disabled?: boolean;
}) {
  return <>
    <fieldset className="choice-settings" disabled={disabled}>
      <legend>Diagramm</legend>
      <div>
        {choiceCharts.map((chart) => {
          const Icon = chartIcons[chart];
          return <button type="button" className="button outline small" key={chart}
            aria-pressed={(settings.chart ?? "bars") === chart} onClick={() => change({ chart })}>
            <Icon size={16} aria-hidden="true" /> {choiceChartLabels[chart]}
          </button>;
        })}
      </div>
    </fieldset>
    <div className="choice-result-fields">
      <label>Ergebniswerte
        <select value={settings.valueLabels ?? "both"} disabled={disabled} onChange={(event) =>
          change({ valueLabels: event.target.value as ChoiceResultSettings["valueLabels"] })}>
          <option value="both">Anzahl und Prozent</option>
          <option value="count">Anzahl</option>
          <option value="percent">Prozent</option>
        </select>
      </label>
      <label>Reihenfolge der Ergebnisse
        <select value={settings.resultOrder ?? "options"} disabled={disabled} onChange={(event) =>
          change({ resultOrder: event.target.value as ChoiceResultSettings["resultOrder"] })}>
          <option value="options">Reihenfolge der Optionen</option>
          <option value="votes">Meiste Stimmen zuerst</option>
        </select>
      </label>
    </div>
  </>;
}
