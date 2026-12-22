export type CoachPlacement = "right" | "left" | "bottom" | "top";
const GAP = 14;
const MARGIN = 12;
const RING = 4;

export interface CoachLayout {
  top: number;
  left: number;
  side: CoachPlacement;
  arrow: number;
  ring: { top: number; left: number; width: number; height: number } | null;
}

const ORDER: Record<CoachPlacement, CoachPlacement[]> = {
  right: ["right", "left", "bottom", "top"],
  left: ["left", "right", "bottom", "top"],
  bottom: ["bottom", "top", "right", "left"],
  top: ["top", "bottom", "right", "left"],
};

/**
 * Where the card goes: the first side in preference order where it fits,
 * clamped into the viewport, plus the arrow offset along the touching edge.
 * Pure — exported for tests.
 */
export function placeCoach(
  anchor: { top: number; left: number; width: number; height: number },
  card: { width: number; height: number },
  viewport: { width: number; height: number },
  prefer: CoachPlacement = "right",
  clearance?: { top: number; left: number; width: number; height: number }
): Omit<CoachLayout, "ring"> {
  const area = clearance ?? anchor;
  const fits = (side: CoachPlacement) => {
    if (side === "right") return area.left + area.width + GAP + card.width <= viewport.width - MARGIN;
    if (side === "left") return area.left - GAP - card.width >= MARGIN;
    if (side === "bottom") return area.top + area.height + GAP + card.height <= viewport.height - MARGIN;
    return area.top - GAP - card.height >= MARGIN;
  };
  const freeSide = ORDER[prefer].find(fits);
  // If no side clears a large group (short or zoomed viewport), prioritise
  // the actual control instead of clamping a distant card over it.
  if (!freeSide && clearance) {
    // At zoom or on a short screen there may be no room for both. Let the
    // reader scroll the page to the coach below the protected group; never
    // clamp the overlay on top of the actual entry, alternatives or instructions.
    return {top:Math.max(MARGIN,area.top+area.height+GAP),left:Math.max(MARGIN,Math.min(viewport.width-MARGIN-card.width,area.left)),side:"bottom",arrow:-1};
  }
  const side = freeSide ?? "bottom";
  const cx0 = anchor.left + anchor.width / 2;
  const cy0 = anchor.top + anchor.height / 2;
  let top: number;
  let left: number;
  if (side === "right" || side === "left") {
    left = side === "right" ? area.left + area.width + GAP : area.left - GAP - card.width;
    top = cy0 - card.height / 2;
  } else {
    top = side === "bottom" ? area.top + area.height + GAP : area.top - GAP - card.height;
    left = cx0 - card.width / 2;
  }
  const maxLeft = Math.max(MARGIN, viewport.width - MARGIN - card.width);
  const maxTop = Math.max(MARGIN, viewport.height - MARGIN - card.height);
  left = Math.min(maxLeft, Math.max(MARGIN, left));
  // Clamp into the viewport only while the anchor is on screen: an anchor
  // scrolled out of view keeps its card beside it instead of pinning the card
  // to the viewport edge, far from what it explains.
  const anchorVisible = anchor.top + anchor.height > 0 && anchor.top < viewport.height;
  if (anchorVisible) top = Math.min(maxTop, Math.max(MARGIN, top));
  const arrow =
    side === "right" || side === "left"
      ? Math.min(card.height - 18, Math.max(18, cy0 - top))
      : Math.min(card.width - 18, Math.max(18, cx0 - left));
  return { top, left, side, arrow };
}


export type CoachRect={top:number;left:number;width:number;height:number};
/** One geometry source for the actual overlay and its synthetic desktop render. */
export function coachElementLayout(anchor:CoachRect,card:{width:number;height:number},viewport:{width:number;height:number},placement:CoachPlacement,clearance?:CoachRect,scroll:{x:number;y:number}={x:0,y:0}):CoachLayout {
  const at=placeCoach(anchor,card,viewport,placement,clearance);
  return {...at,top:at.top+scroll.y,left:at.left+scroll.x,arrow:clearance?-1:at.arrow,
    ring:{top:anchor.top-RING+scroll.y,left:anchor.left-RING+scroll.x,width:anchor.width+RING*2,height:anchor.height+RING*2}};
}

/** EmptyHero uses display:contents in its compact layout. Protect actual
 * headings/actions/links, not an empty parent rect, while avoiding hidden clones. */
export function coachClearanceBounds(anchor:HTMLElement,selector?:string):CoachRect|undefined {
  if(!selector)return;
  const group=anchor.closest<HTMLElement>(selector);if(!group)return;
  const measured=group.getBoundingClientRect();if(measured.width>0&&measured.height>0)return measured;
  const elements=[...group.children,...group.querySelectorAll("a,button,input,select,summary")];
  const visible=elements.filter(el=>!el.closest('[hidden],[inert]')&&el.getClientRects().length).map(el=>el.getBoundingClientRect()).filter(r=>r.width>0&&r.height>0);
  if(!visible.length)return;
  const top=Math.min(...visible.map(r=>r.top)),left=Math.min(...visible.map(r=>r.left));
  return {top,left,width:Math.max(...visible.map(r=>r.right))-left,height:Math.max(...visible.map(r=>r.bottom))-top};
}
