import React from "react";
import { Text, View } from "react-native";
import { PressableScale as Pressable } from "./PressableScale";
import { GroupLabel } from "../OnboardingStepLayout";
import { fonts, palette, radius, text } from "../../lib/theme";
import { useTheme } from "../../lib/theme/ThemeContext";
import { DAY_ORDER, type DayOfWeek } from "../../lib/planEngine/types";
import { qualityCountForDays, reconcileQualityDays } from "../../lib/planEngine";

const DAYS: Record<DayOfWeek, { initial: string; full: string }> = {
  mon: { initial: "M", full: "Monday" },
  tue: { initial: "T", full: "Tuesday" },
  wed: { initial: "W", full: "Wednesday" },
  thu: { initial: "T", full: "Thursday" },
  fri: { initial: "F", full: "Friday" },
  sat: { initial: "S", full: "Saturday" },
  sun: { initial: "S", full: "Sunday" },
};

/** The long-run day to use after the current one was removed: a weekend day among the chosen ones, else the last chosen. */
export function pickLongRunDay(runDays: DayOfWeek[]): DayOfWeek | undefined {
  return runDays.find((d) => d === "sun") ?? runDays.find((d) => d === "sat") ?? runDays[runDays.length - 1];
}

/**
 * Words for a quality-day choice that works against itself, or null when it is fine. The choice is still the
 * runner's to make: this only says why a day might be a poor fit.
 */
export function qualityWarning(runDays: DayOfWeek[], longRunDay: DayOfWeek | undefined, qualityDays: DayOfWeek[]): string | null {
  if (!longRunDay || qualityDays.length === 0) return null;
  const index = (d: DayOfWeek) => DAY_ORDER.indexOf(d);
  const dayBeforeLong = DAY_ORDER[(index(longRunDay) + 6) % 7];
  if (qualityDays.includes(dayBeforeLong)) return `A hard run on ${DAYS[dayBeforeLong].full}, the day before your long run, can leave your legs tired for it.`;
  const sorted = [...qualityDays].sort((a, b) => index(a) - index(b));
  for (let i = 0; i < sorted.length; i++) {
    const next = sorted[(i + 1) % sorted.length];
    if (sorted.length > 1 && (index(sorted[i]) + 1) % 7 === index(next)) return "Two hard runs on back-to-back days is a lot. A day between them helps.";
  }
  return null;
}

interface Props {
  runDays: DayOfWeek[];
  longRunDay: DayOfWeek | undefined;
  qualityDays: DayOfWeek[];
  onChange: (runDays: DayOfWeek[], longRunDay: DayOfWeek | undefined, qualityDays: DayOfWeek[]) => void;
}

/**
 * Three steps on one screen: tap the days you will run (a filled circle), tap which of those is your long
 * run, then which are your quality runs (tempo or intervals). Only the days chosen before appear in the next
 * row, and every other run day is an easy run.
 */
export function RunDaysPicker({ runDays, longRunDay, qualityDays, onChange }: Props) {
  const { colors } = useTheme();
  const wanted = longRunDay ? qualityCountForDays(runDays.length) : 0;
  const candidates = runDays.filter((d) => d !== longRunDay);
  const warning = qualityWarning(runDays, longRunDay, qualityDays);

  function toggleRunDay(day: DayOfWeek) {
    const next = runDays.includes(day) ? runDays.filter((d) => d !== day) : DAY_ORDER.filter((d) => d === day || runDays.includes(d));
    const long = longRunDay && next.includes(longRunDay) ? longRunDay : pickLongRunDay(next);
    onChange(next, long, long ? reconcileQualityDays(next, long, qualityDays) : []);
  }

  function chooseLongRun(day: DayOfWeek) {
    onChange(runDays, day, reconcileQualityDays(runDays, day, qualityDays));
  }

  function chooseQuality(day: DayOfWeek) {
    if (qualityDays.includes(day)) return; // a week always holds this many: pick another day to move one
    const next = wanted <= 1 ? [day] : DAY_ORDER.filter((d) => d === day || qualityDays.slice(1).includes(d));
    onChange(runDays, longRunDay, next);
  }

  return (
    <View style={{ gap: 22 }}>
      <View style={{ gap: 10 }}>
        <GroupLabel>Days you will run</GroupLabel>
        <View style={{ flexDirection: "row", gap: 8 }} accessibilityRole="list">
          {DAY_ORDER.map((day) => {
            const selected = runDays.includes(day);
            return (
              <Pressable
                key={day}
                onPress={() => toggleRunDay(day)}
                accessibilityRole="checkbox"
                accessibilityLabel={DAYS[day].full}
                accessibilityState={{ checked: selected }}
                style={{
                  flex: 1,
                  aspectRatio: 1,
                  maxHeight: 48,
                  borderRadius: 999,
                  alignItems: "center",
                  justifyContent: "center",
                  backgroundColor: selected ? colors.accentFill : "transparent",
                  borderWidth: selected ? 0 : 1.5,
                  borderColor: colors.textFaint,
                }}
              >
                <Text style={{ fontFamily: fonts.monoSemiBold, ...text("body"), color: selected ? palette.onAccent : colors.textDim }}>{DAYS[day].initial}</Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      <View style={{ gap: 10 }}>
        <GroupLabel>Which one is your long run?</GroupLabel>
        {runDays.length === 0 ? (
          <Text style={{ fontFamily: fonts.body, ...text("body"), color: colors.textDim }}>Pick your running days above first.</Text>
        ) : (
          <DayChips days={runDays} isSelected={(d) => d === longRunDay} onPress={chooseLongRun} role="radio" suffix="long run" colors={colors} />
        )}
      </View>

      {wanted > 0 && (
        <View style={{ gap: 10 }}>
          <GroupLabel>{wanted === 1 ? "Which day is your quality run?" : `Which ${wanted} days are your quality runs?`}</GroupLabel>
          <Text style={{ fontFamily: fonts.body, ...text("caption"), color: colors.textDim }}>
            A harder session: tempo, intervals or a progression. Your other run days are easy.
          </Text>
          <DayChips days={candidates} isSelected={(d) => qualityDays.includes(d)} onPress={chooseQuality} role="radio" suffix="quality run" colors={colors} />
          {warning && <Text style={{ fontFamily: fonts.body, ...text("caption"), color: colors.warningText }}>{warning}</Text>}
        </View>
      )}
    </View>
  );
}

function DayChips({
  days,
  isSelected,
  onPress,
  role,
  suffix,
  colors,
}: {
  days: DayOfWeek[];
  isSelected: (day: DayOfWeek) => boolean;
  onPress: (day: DayOfWeek) => void;
  role: "radio";
  suffix: string;
  colors: ReturnType<typeof useTheme>["colors"];
}) {
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }} accessibilityRole="radiogroup">
      {days.map((day) => {
        const selected = isSelected(day);
        return (
          <Pressable
            key={day}
            onPress={() => onPress(day)}
            accessibilityRole={role}
            accessibilityLabel={`${DAYS[day].full}, ${suffix}`}
            accessibilityState={{ selected }}
            style={{
              paddingHorizontal: 16,
              minHeight: 44,
              borderRadius: radius.md,
              alignItems: "center",
              justifyContent: "center",
              backgroundColor: selected ? colors.accentFill : "transparent",
              borderWidth: selected ? 0 : 1.5,
              borderStyle: "dashed",
              borderColor: colors.textFaint,
            }}
          >
            <Text style={{ fontFamily: fonts.monoSemiBold, ...text("body"), color: selected ? palette.onAccent : colors.textDim }}>{DAYS[day].full.slice(0, 3)}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** "4 runs · long run on Saturday · quality on Tuesday", or null until the days and the long run are chosen. */
export function runDaysSummary(runDays: DayOfWeek[], longRunDay: DayOfWeek | undefined, qualityDays: DayOfWeek[] = []): string | null {
  if (runDays.length === 0 || !longRunDay) return null;
  const quality = qualityDays.length > 0 ? ` · quality on ${qualityDays.map((d) => DAYS[d].full).join(" and ")}` : "";
  return `${runDays.length} ${runDays.length === 1 ? "run" : "runs"} a week · long run on ${DAYS[longRunDay].full}${quality}`;
}
