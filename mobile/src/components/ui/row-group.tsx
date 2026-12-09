import { Children, Fragment, isValidElement, useCallback, useLayoutEffect, useMemo, useRef, useState, type ReactElement, type ReactNode } from "react";
import type { StyleProp, ViewStyle } from "react-native";

import { useTheme } from "@/theme";

import { Divider } from "./divider";
import { RowGroupItemContext, type RowGroupItem } from "./row-context";
import { Surface } from "./surface";

/** Arrays, fragments (nested too) and conditionals collapse to the list of real rows. */
function rows(children: ReactNode, prefix = ""): ReactElement[] {
  const out: ReactElement[] = [];
  Children.toArray(children).forEach((child, index) => {
    // `{count && <Row />}` leaves a stray 0 or ""; bare text is never a row.
    if (!isValidElement(child)) return;
    const key = `${prefix}${child.key ?? index}`;
    if (child.type === Fragment) out.push(...rows((child.props as { children?: ReactNode }).children, `${key}/`));
    else out.push(<Fragment key={key}>{child}</Fragment>);
  });
  return out;
}

function Item({ separator, children }: { separator: boolean; children: ReactNode }) {
  const t = useTheme();
  const claims = useRef(0);
  const [fallback, setFallback] = useState(false);

  const claim = useCallback(() => {
    claims.current += 1;
    setFallback(false);
    return () => {
      claims.current -= 1;
      if (claims.current === 0) setFallback(true);
    };
  }, []);

  // Children's layout effects run first: if no `Row` claimed the hairline, draw the default one.
  useLayoutEffect(() => {
    if (claims.current === 0) setFallback(true);
  }, []);

  const item = useMemo<RowGroupItem>(() => ({ separator, claim }), [separator, claim]);

  return (
    <RowGroupItemContext value={item}>
      {separator && fallback ? <Divider inset={t.space.lg} /> : null}
      {children}
    </RowGroupItemContext>
  );
}

/** Surface whose children are `Row`s, separated by hairlines that start where the row text starts. */
export function RowGroup({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const items = rows(children);
  if (items.length === 0) return null;
  return (
    <Surface padded={false} style={style}>
      {items.map((child, index) => (
        <Item key={child.key} separator={index > 0}>
          {child}
        </Item>
      ))}
    </Surface>
  );
}
