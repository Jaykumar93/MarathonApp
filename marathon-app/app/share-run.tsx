import React, { useEffect, useMemo, useRef, useState } from "react";
import { PixelRatio, Platform, ScrollView, StyleSheet, Text, View } from "react-native";
import { PressableScale as Pressable } from "../components/ui/PressableScale";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useLocalSearchParams, useRouter } from "expo-router";
import ViewShot, { type ViewShotRef } from "react-native-view-shot";
import Svg, { Defs, Pattern, Rect } from "react-native-svg";
import * as Sharing from "expo-sharing";
import { File, Paths } from "expo-file-system";
import { useAuth } from "../lib/auth/AuthContext";
import { getActivityById, type ActivityRow } from "../lib/data/activities";
import { formatDistance, formatPace } from "../lib/units";
import { SESSION_TYPE_LABEL } from "../lib/sessionTypes";
import { fonts, spacing, type, text, fs, radius } from "../lib/theme";
import { useTheme, type Colors } from "../lib/theme/ThemeContext";
import { PrimaryButton } from "../components/ui/PrimaryButton";
import { ScreenHeader, SCREEN_TOP_GAP } from "../components/ui/ScreenHeader";
import { SectionLabel } from "../components/ui/SectionLabel";
import {
  ShareRouteCard,
  SHARE_TEMPLATES,
  SHARE_CARD_WIDTH,
  SHARE_CARD_HEIGHT,
  SHARE_EXPORT_WIDTH,
  SHARE_EXPORT_HEIGHT,
  type ShareTemplate,
} from "../components/ShareRouteCard";
import type { RoutePoint } from "../lib/gpsStats";
import { serializeGpx } from "../lib/export/gpx";
import { serializeTcx } from "../lib/export/tcx";
import { saveImageToDevice } from "../lib/export/saveImage";
import type { ExportActivity } from "../lib/export/types";
import { Toggle } from "../components/ui/Toggle";

type ExportFormat = "gpx" | "tcx";

const EXPORT_MIME: Record<ExportFormat, string> = {
  gpx: "application/gpx+xml",
  tcx: "application/vnd.garmin.tcx+xml",
};

/**
 * The card is designed at 288 x 512, but a screenshot library can only resample a view it captured at its
 * own pixel size, and stretching that up to 1080 x 1920 blurs every edge (text, route, photo). So the view that
 * is captured is laid out at the export size itself (1080 x 1920 device pixels), with the card scaled up inside
 * it (vector text and the route are redrawn sharp, a photo is drawn from its full resolution), and the whole
 * thing scaled back down for the on-screen preview. Web captures at the card's own size, as before.
 */
const EXPORT_SCALE = Platform.OS === "web" ? 1 : SHARE_EXPORT_WIDTH / PixelRatio.get() / SHARE_CARD_WIDTH;
const CAPTURE_WIDTH = SHARE_CARD_WIDTH * EXPORT_SCALE;
const CAPTURE_HEIGHT = SHARE_CARD_HEIGHT * EXPORT_SCALE;

function formatDateShort(iso: string): string {
  const d = new Date(iso + "T00:00:00Z");
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
}

function formatDuration(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.round(seconds % 60);
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` : `${m}:${String(s).padStart(2, "0")}`;
}

/**
 * Reached from run-summary.tsx's Route card - captures ShareRouteCard as a
 * real image (react-native-view-shot) and hands it to the OS share sheet
 * (expo-sharing), both of which work in plain Expo Go, no dev build
 * needed. Three fixed templates (see ShareRouteCard) rather than a
 * freeform position/font editor - see the implementation log for why.
 * Each design is a portrait 9:16, transparent-background PNG, and can be
 * either shared through the OS share sheet or downloaded to a folder.
 *
 * The template picker is a swiped, paged carousel of the actual full-size
 * cards rather than tappable buttons - and doubles as the capture source:
 * the outer box is sized to exactly one card and clips its content, so
 * capturing it (react-native-view-shot respects that clipping, same as
 * any screenshot of a paged ScrollView would) grabs only whichever card is
 * currently swiped into view, never a mid-scroll sliver of its neighbors.
 */
export default function ShareRun() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { profile } = useAuth();
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const { id } = useLocalSearchParams<{ id: string }>();
  const unit = profile?.distance_unit ?? "km";

  const [activity, setActivity] = useState<ActivityRow | null>(null);
  const [loading, setLoading] = useState(true);
  const [template, setTemplate] = useState<ShareTemplate>("classic");
  const [usePhotoBackground, setUsePhotoBackground] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [shareAvailable, setShareAvailable] = useState(true);
  const [exporting, setExporting] = useState<ExportFormat | null>(null);
  const viewShotRef = useRef<ViewShotRef>(null);
  // Web only: the card's own element, captured directly (see captureCard).
  const webCardRef = useRef<View>(null);

  useEffect(() => {
    if (!id) return;
    getActivityById(id).then((a) => {
      setActivity(a);
      setLoading(false);
    });
  }, [id]);

  useEffect(() => {
    Sharing.isAvailableAsync().then(setShareAvailable);
  }, []);

  function goBack() {
    if (router.canGoBack()) router.back();
    else router.replace("/(tabs)/activity");
  }

  function showNotice(message: string) {
    setNotice(message);
    setTimeout(() => setNotice((current) => (current === message ? null : current)), 3500);
  }

  /**
   * The card as a 1080 x 1920 PNG. On a phone the view that is captured is already laid out at that size (see
   * EXPORT_SCALE). On web the library renders the card at its small size and stretches the result, which blurs
   * it, so the card's element is rendered by html2canvas directly at 3.75x instead.
   */
  async function captureCard(): Promise<string> {
    if (Platform.OS === "web") {
      const node = webCardRef.current as unknown as HTMLElement | null;
      if (!node) throw new Error("The card is not ready yet.");
      const { default: html2canvas } = await import("html2canvas");
      const canvas = await html2canvas(node, { scale: SHARE_EXPORT_WIDTH / SHARE_CARD_WIDTH, useCORS: true, backgroundColor: null });
      return canvas.toDataURL("image/png");
    }
    if (!viewShotRef.current) throw new Error("The card is not ready yet.");
    return viewShotRef.current.capture();
  }

  async function handleShare() {
    if (!viewShotRef.current && Platform.OS !== "web") return;
    setSharing(true);
    try {
      const uri = await captureCard();
      await Sharing.shareAsync(uri, { mimeType: "image/png", dialogTitle: "Share your run" });
    } finally {
      setSharing(false);
    }
  }

  async function handleDownload() {
    if ((!viewShotRef.current && Platform.OS !== "web") || !activity) return;
    setDownloading(true);
    try {
      const uri = await captureCard();
      const filename = `cursus-${template}-${activity.start_time.slice(0, 10)}-${Date.now()}-hd.png`; // "-hd": a download from the sharp 1080 x 1920 capture, so an older one is easy to tell apart
      const saved = await saveImageToDevice(uri, filename);
      if (saved) showNotice("Saved - find it in the folder you picked.");
    } catch {
      showNotice("Couldn't save that image. Try again, or pick a different folder.");
    } finally {
      setDownloading(false);
    }
  }

  function handleCarouselSettle(offsetX: number) {
    const page = Math.round(offsetX / SHARE_CARD_WIDTH);
    const next = SHARE_TEMPLATES[page]?.id;
    if (next) setTemplate(next);
  }

  if (loading) {
    return (
      <View style={styles.center}>
        <Text style={styles.body}>Loading…</Text>
      </View>
    );
  }

  if (!activity) {
    return (
      <View style={styles.center}>
        <Text style={styles.body}>Couldn't find that run.</Text>
      </View>
    );
  }

  const route = Array.isArray(activity.route)
    ? (activity.route as RoutePoint[]).filter((p) => typeof p?.lat === "number" && typeof p?.lng === "number")
    : [];
  const photos = Array.isArray(activity.photo_urls) ? activity.photo_urls : [];
  const distanceKm = activity.distance_meters / 1000;
  const paceSecondsPerKm = distanceKm > 0 ? activity.duration_seconds / distanceKm : null;

  const cardProps = {
    route,
    distanceLabel: formatDistance(distanceKm, unit),
    durationLabel: formatDuration(activity.duration_seconds),
    paceLabel: formatPace(paceSecondsPerKm, unit),
    dateLabel: formatDateShort(activity.start_time.slice(0, 10)),
    sessionTypeLabel: SESSION_TYPE_LABEL[activity.activity_type] ?? activity.activity_type,
    backgroundPhotoUri: usePhotoBackground && photos.length > 0 ? photos[0] : undefined,
  };

  async function handleExport(format: ExportFormat) {
    if (!activity) return;
    setExporting(format);
    try {
      const exportActivity: ExportActivity = {
        name: activity.name,
        activityType: activity.activity_type,
        startTime: activity.start_time,
        distanceMeters: activity.distance_meters,
        durationSeconds: activity.duration_seconds,
      };
      const content = format === "gpx" ? serializeGpx(exportActivity, route) : serializeTcx(exportActivity, route);
      const filename = `${activity.start_time.slice(0, 10)}-run.${format}`;

      if (Platform.OS === "web") {
        // expo-sharing can't share local file URIs on web (see lib docs) -
        // a plain Blob + anchor-download is the standard browser fallback,
        // and also what this project's web-based dev/preview workflow needs
        // to be testable at all in the Browser tool.
        const blob = new Blob([content], { type: EXPORT_MIME[format] });
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = filename;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        URL.revokeObjectURL(url);
      } else {
        const file = new File(Paths.cache, filename);
        if (file.exists) file.delete();
        file.write(content);
        await Sharing.shareAsync(file.uri, { mimeType: EXPORT_MIME[format], dialogTitle: `Export ${format.toUpperCase()}` });
      }
    } finally {
      setExporting(null);
    }
  }

  return (
    <View style={[styles.screen, { paddingTop: SCREEN_TOP_GAP + insets.top }]}>
      <View style={styles.topRow}>
        <ScreenHeader title="Share" onBack={goBack} />
      </View>

      <ScrollView
        style={styles.scrollFlex}
        contentContainerStyle={[styles.scrollContent, { paddingBottom: 32 + insets.bottom }]}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.previewWrap}>
          {/* Sits behind the capture box, not inside it - this is only here so
              the transparent areas (and the white text) are visible while
              previewing; it is never part of the exported PNG. */}
          <View style={styles.checkerboard} pointerEvents="none">
            <Svg width={SHARE_CARD_WIDTH} height={SHARE_CARD_HEIGHT}>
              <Defs>
                <Pattern id="checker" width={24} height={24} patternUnits="userSpaceOnUse">
                  <Rect x={0} y={0} width={24} height={24} fill="#2a2d33" />
                  <Rect x={0} y={0} width={12} height={12} fill="#3a3d44" />
                  <Rect x={12} y={12} width={12} height={12} fill="#3a3d44" />
                </Pattern>
              </Defs>
              <Rect x={0} y={0} width={SHARE_CARD_WIDTH} height={SHARE_CARD_HEIGHT} fill="url(#checker)" />
            </Svg>
          </View>
          <View
            style={
              EXPORT_SCALE === 1
                ? undefined
                : { width: CAPTURE_WIDTH, height: CAPTURE_HEIGHT, transform: [{ scale: 1 / EXPORT_SCALE }], transformOrigin: "top left" }
            }
          >
          <ViewShot
            ref={viewShotRef}
            options={{
              format: "png",
              quality: 1,
              width: SHARE_EXPORT_WIDTH,
              height: SHARE_EXPORT_HEIGHT,
              result: Platform.OS === "web" ? "data-uri" : "tmpfile",
            }}
            style={[styles.captureBox, { width: CAPTURE_WIDTH, height: CAPTURE_HEIGHT }]}
          >
            <View
              ref={webCardRef}
              collapsable={false}
              style={
                EXPORT_SCALE === 1
                  ? { width: SHARE_CARD_WIDTH, height: SHARE_CARD_HEIGHT }
                  : { width: SHARE_CARD_WIDTH, height: SHARE_CARD_HEIGHT, transform: [{ scale: EXPORT_SCALE }], transformOrigin: "top left" }
              }
            >
            <ScrollView
              horizontal
              pagingEnabled
              showsHorizontalScrollIndicator={false}
              onMomentumScrollEnd={(e) => handleCarouselSettle(e.nativeEvent.contentOffset.x)}
            >
              {SHARE_TEMPLATES.map((t) => (
                <View key={t.id} style={styles.carouselPage}>
                  <ShareRouteCard template={t.id} {...cardProps} />
                </View>
              ))}
            </ScrollView>
            </View>
          </ViewShot>
          </View>
        </View>

        <View style={styles.dotsRow}>
          {SHARE_TEMPLATES.map((t) => (
            <View key={t.id} style={[styles.dot, t.id === template && styles.dotActive]} />
          ))}
        </View>
        <Text style={styles.templateName}>{SHARE_TEMPLATES.find((t) => t.id === template)?.label}</Text>
        <Text style={styles.swipeHint}>Swipe the card to change design</Text>
        <Text style={styles.transparentHint}>
          {usePhotoBackground && photos.length > 0
            ? "Photo background on - the image won't be transparent."
            : "Saved as a transparent PNG (1080 × 1920) - the checkerboard isn't part of the image."}
        </Text>

        {photos.length > 0 && (
          <View style={styles.toggleRow}>
            <Text style={styles.toggleLabel}>Use photo as background</Text>
            <Toggle
              value={usePhotoBackground}
              onValueChange={setUsePhotoBackground}
            />
          </View>
        )}

        <View style={styles.actionsBlock}>
          {notice && <Text style={styles.notice}>{notice}</Text>}
          <PrimaryButton
            label={sharing ? "Preparing…" : "Share"}
            onPress={handleShare}
            disabled={sharing || downloading || !shareAvailable}
            loading={sharing}
          />
          <View style={{ height: 10 }} />
          <PrimaryButton
            label={downloading ? "Saving…" : "Download image"}
            variant="secondary"
            onPress={handleDownload}
            disabled={downloading || sharing}
            loading={downloading}
          />
        </View>

        {activity.notes && (
          <View style={styles.descriptionBlock}>
            <SectionLabel>Description</SectionLabel>
            <Text style={styles.descriptionText}>{activity.notes}</Text>
          </View>
        )}

        {route.length >= 2 && (
          <View style={styles.exportBlock}>
            <SectionLabel>Export run data</SectionLabel>
            <View style={styles.exportRow}>
              <Pressable
                style={styles.exportButton}
                onPress={() => handleExport("gpx")}
                disabled={exporting !== null}
                accessibilityRole="button"
              >
                <Text style={styles.exportButtonText}>{exporting === "gpx" ? "Exporting…" : "GPX file"}</Text>
              </Pressable>
              <Pressable
                style={styles.exportButton}
                onPress={() => handleExport("tcx")}
                disabled={exporting !== null}
                accessibilityRole="button"
              >
                <Text style={styles.exportButtonText}>{exporting === "tcx" ? "Exporting…" : "TCX file"}</Text>
              </Pressable>
            </View>
          </View>
        )}

        {!shareAvailable && <Text style={styles.unavailableNote}>Sharing isn't available in this preview - it'll work on your device.</Text>}
      </ScrollView>

    </View>
  );
}

function createStyles(colors: Colors) {
  return StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.screenBg, paddingTop: 20 },
  center: { flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: colors.screenBg },
  body: { fontFamily: fonts.body, ...text("body"), color: colors.textDim },
  topRow: { marginBottom: 14, paddingHorizontal: spacing.screenPadding },
  scrollFlex: { flex: 1 },
  scrollContent: { paddingHorizontal: spacing.screenPadding },
  previewWrap: { alignSelf: "center", width: SHARE_CARD_WIDTH, height: SHARE_CARD_HEIGHT, marginTop: 6, borderRadius: radius.lg, overflow: "hidden" },
  checkerboard: { position: "absolute", top: 0, left: 0 },
  // No borderRadius/background here - the capture must stay a plain,
  // transparent rectangle (previewWrap's own rounding only clips the
  // on-screen preview, outside the capture).
  captureBox: { width: SHARE_CARD_WIDTH, height: SHARE_CARD_HEIGHT, overflow: "hidden" },
  carouselPage: { width: SHARE_CARD_WIDTH, height: SHARE_CARD_HEIGHT },
  dotsRow: { flexDirection: "row", justifyContent: "center", gap: 6, marginTop: 14 },
  dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: colors.cardLine },
  dotActive: { backgroundColor: colors.accent, width: 16 },
  templateName: { fontFamily: fonts.bodySemiBold, ...text("body"), color: colors.textPrimary, textAlign: "center", marginTop: 8 },
  swipeHint: { fontFamily: fonts.body, ...text("caption"), color: colors.textFaint, textAlign: "center", marginTop: 2 },
  transparentHint: { fontFamily: fonts.body, ...text("caption"), color: colors.textFaint, textAlign: "center", marginTop: 8, paddingHorizontal: 12 },
  toggleRow: {
    borderWidth: 1,
    borderColor: colors.cardLine,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: colors.cardBg,
    borderRadius: spacing.cardRadius,
    paddingHorizontal: 16,
    paddingVertical: 12,
    marginTop: 20,
  },
  toggleLabel: { fontFamily: fonts.bodyMedium, ...text("body"), color: colors.textPrimary },
  descriptionBlock: { marginTop: 18 },
  descriptionText: { fontFamily: fonts.body, fontSize: fs.body, includeFontPadding: false, color: colors.textDim, lineHeight: 19 },
  exportBlock: { marginTop: 22 },
  actionsBlock: { marginTop: 18 },
  exportRow: { flexDirection: "row", gap: 10 },
  exportButton: {
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 12,
    paddingHorizontal: 22,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.cardLine,
    backgroundColor: colors.cardBg,
  },
  exportButtonText: { fontFamily: fonts.bodySemiBold, ...text("body"), color: colors.textPrimary },
  unavailableNote: { fontFamily: fonts.body, fontSize: type.pFaint, color: colors.textFaint, textAlign: "center", marginTop: 16 },
  // Solid, with a hairline on top - the buttons float over the scrolling content,
  // and without a background the export row showed through behind them.
  shareButtonWrap: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: spacing.screenPadding,
    paddingTop: 12,
    backgroundColor: colors.screenBg,
    borderTopWidth: 1,
    borderTopColor: colors.cardLine,
  },
  buttonRow: { flexDirection: "row", gap: 10 },
  buttonSlot: { flex: 1 },
  notice: {
    fontFamily: fonts.bodyMedium,
    ...text("small"),
    color: colors.textPrimary,
    textAlign: "center",
    backgroundColor: colors.cardBg,
    borderRadius: radius.md,
    paddingVertical: 8,
    paddingHorizontal: 12,
    marginBottom: 10,
    overflow: "hidden",
  },
  });
}
