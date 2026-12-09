import { Stack, useRouter } from "expo-router";
import { useState } from "react";
import { ScrollView, View } from "react-native";
import { KeyboardStickyView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Button, ErrorNote, Field, Input, SheetHeader, Skeleton, Text, useToast } from "@/components/ui";
import { plural } from "@/lib/format";
import { haptic } from "@/lib/haptics";
import { useBlueprints, useBootstrap, useCreateProject } from "@/lib/queries";
import { routes } from "@/lib/routes";
import { useTheme } from "@/theme";

import { NAME_RULE, isValidName, nameProblem, normalizeName } from "./project-name";
import { StartingPointRow } from "./starting-point-row";

/** The "Blank project" choice; never sent to the server as a blueprint id. */
const BLANK = "__blank__";

/**
 * New project — one sheet: a name, then where to start from. The focal element
 * is the list of starting points, each priced (as an estimate) before anything
 * is created; the one action is pinned below and rides above the keyboard.
 */
export function NewProjectScreen() {
  const t = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const toast = useToast();
  const boot = useBootstrap();
  const blueprints = useBlueprints();
  const create = useCreateProject();

  const [name, setName] = useState("");
  // The field has been left at least once: from then on "too short" is worth saying.
  const [nameSettled, setNameSettled] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);
  // Measured height of the native sheet footer (Android only; see below).
  const [footerHeight, setFooterHeight] = useState(0);

  const busy = create.isPending;
  // Until the user picks, the first blueprint is the starting point; with none on offer, blank is.
  const choice = picked ?? blueprints.data?.[0]?.id ?? (blueprints.data ? BLANK : undefined);
  const problem = nameProblem(name, nameSettled);

  const blocked =
    boot.data?.role === "viewer"
      ? "Your viewer role can explore projects. An editor or admin can create one."
      : !name
        ? "Give the project a name first."
        : !isValidName(name)
          ? (nameProblem(name, true) ?? "Fix the project name first.")
          : choice === undefined
            ? blueprints.isPending
              ? "Loading blueprints…"
              : "Pick a starting point."
            : undefined;

  const close = () => (router.canGoBack() ? router.back() : router.replace(routes.projects()));

  /** Any edit after a failed attempt retires that attempt's error; the draft itself is never cleared. */
  const edited = () => {
    if (create.isError) create.reset();
  };

  const pick = (id: string) => {
    if (id === choice) return;
    haptic.select();
    setPicked(id);
    edited();
  };

  const submit = () => {
    if (blocked || busy || choice === undefined) return;
    create.mutate(
      { name, blueprintId: choice === BLANK ? undefined : choice },
      {
        onSuccess: (project) => {
          haptic.success();
          toast.show({ title: "Project created", body: `${project.name} is ready to edit. Nothing is deployed yet.`, tone: "ok" });
          // Replacing the sheet's route dismisses the sheet and lands on the new project.
          router.replace(routes.project(project.id));
        },
        onError: () => haptic.error(),
      },
    );
  };

  const footerPad = Math.max(insets.bottom, t.space.lg);
  /**
   * An Android sheet is laid out at its tallest detent and slid down to the
   * shorter one, so a footer in the content would sit below the fold. There
   * the screen's native sheet footer carries the action (it tracks the detent
   * and the keyboard itself) and the list is padded by its measured height.
   */
  const nativeFooter = process.env.EXPO_OS === "android";

  const footer = (
    <View
      onLayout={nativeFooter ? (event) => setFooterHeight(event.nativeEvent.layout.height) : undefined}
      style={{ backgroundColor: t.c.overlay, borderTopWidth: 1, borderTopColor: t.c.rule, paddingHorizontal: t.space.gutter, paddingTop: t.space.md, paddingBottom: footerPad, gap: t.space.md }}>
      <ErrorNote error={create.error} title="Could not create the project" />
      <Button title="Create project" full loading={busy} disabled={!!blocked} disabledReason={blocked} onPress={submit} />
    </View>
  );

  return (
    <View style={{ flex: 1, backgroundColor: t.c.overlay }}>
      <Stack.Screen options={{ title: "New project", unstable_sheetFooter: nativeFooter ? () => footer : undefined }} />
      <SheetHeader title="New project" subtitle="An editable manifest to start from. Nothing is deployed." onClose={close} />

      <ScrollView nestedScrollEnabled keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" contentContainerStyle={{ paddingTop: t.space.sm, paddingBottom: t.space.xl + (nativeFooter ? footerHeight : 0), gap: t.space.xl }}>
        <View style={{ paddingHorizontal: t.space.gutter }}>
          <Field label="Project name" hint={NAME_RULE} error={problem}>
            <Input
              value={name}
              onChangeText={(text) => {
                setName(normalizeName(text));
                edited();
              }}
              onBlur={() => setNameSettled(true)}
              placeholder="atlas"
              accessibilityLabel="Project name"
              mono
              invalid={!!problem}
              editable={!busy}
              autoCapitalize="none"
              autoCorrect={false}
              spellCheck={false}
              autoComplete="off"
              returnKeyType="done"
            />
          </Field>
        </View>

        <View style={{ gap: t.space.sm }}>
          <View style={{ paddingHorizontal: t.space.gutter, gap: t.space.xs }}>
            <Text variant="label" tone="faint">
              Start from a blueprint
            </Text>
            <Text variant="secondary" tone="mute">
              An opinionated starting system, priced before you commit.
            </Text>
          </View>

          <View accessibilityRole="radiogroup" accessibilityLabel="Starting point" style={{ borderTopWidth: 1, borderBottomWidth: 1, borderColor: t.c.rule }}>
            {blueprints.isPending ? (
              <View style={{ paddingHorizontal: t.space.gutter, paddingVertical: t.space.lg, gap: t.space.lg }}>
                {[0, 1, 2].map((index) => (
                  <View key={index} style={{ gap: t.space.sm }}>
                    <Skeleton width="48%" />
                    <Skeleton width="86%" height={12} />
                  </View>
                ))}
              </View>
            ) : blueprints.data ? (
              blueprints.data.map((blueprint, index) => (
                <StartingPointRow
                  key={blueprint.id}
                  title={blueprint.name}
                  summary={blueprint.summary}
                  counts={`${plural(blueprint.services, "service")} · ${plural(blueprint.resources, "resource")}`}
                  estMonthlyUsd={blueprint.estMonthlyUsd}
                  tags={blueprint.tags}
                  selected={choice === blueprint.id}
                  disabled={busy}
                  first={index === 0}
                  onPress={() => pick(blueprint.id)}
                />
              ))
            ) : (
              <View style={{ paddingHorizontal: t.space.gutter, paddingVertical: t.space.lg }}>
                <ErrorNote error={blueprints.error} title="Could not load blueprints" onRetry={() => void blueprints.refetch()} />
              </View>
            )}
            <StartingPointRow
              title="Blank project"
              summary="An empty system. You add services and resources on the System map."
              counts={`${plural(0, "service")} · ${plural(0, "resource")}`}
              estMonthlyUsd={0}
              first={blueprints.data?.length === 0}
              selected={choice === BLANK}
              disabled={busy}
              onPress={() => pick(BLANK)}
            />
          </View>

          <Text variant="meta" tone="faint" style={{ paddingHorizontal: t.space.gutter }}>
            Monthly costs are estimates for the starting system, before any change you make.
          </Text>
        </View>
      </ScrollView>

      {/* Rides the keyboard's real frame; while it is open the home-indicator padding is given back. */}
      {nativeFooter ? null : <KeyboardStickyView offset={{ opened: footerPad - t.space.md }}>{footer}</KeyboardStickyView>}
    </View>
  );
}
