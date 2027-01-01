function compare(a, b) {
  return a.start - b.start || b.end - a.end || a.id.localeCompare(b.id);
}

export function placeCard(shell, item, zoom, profile) {
  const { start, end, column, span, columns } = item;
  const height = (end - start) * zoom;
  // Keep labels visible when a weekly preset clips the beginning of a card.
  if (profile) {
    const inset = Math.max(0, profile.start * 60 - start) * zoom;
    if (shell.classList.contains("padding")) {
      const { style } = shell.firstElementChild;
      style.marginTop = inset ? inset + "px" : "";
      style.height = inset ? "calc(100% - " + inset + "px)" : "";
    } else shell.style.paddingTop = inset ? inset + 5 + "px" : "";
  }
  shell.classList.toggle("dpc-short", height < 72);
  shell.classList.toggle("dpc-tiny", height < 44);
  Object.assign(shell.style, {
    top: start * zoom + "px", height: height + "px",
    left: column * 100 / columns + "%", width: span * 100 / columns + "%",
  });
}

function intersects(a, b) {
  return a.start < b.end && b.start < a.end;
}

// Each automatic lane is sorted and non-overlapping. Only its first item
// ending after the candidate's start can block expansion.
function occupied(lane,item) {
  let lo=0,hi=lane.length;
  while(lo<hi){
    const mid=(lo+hi)>>>1;
    if(lane[mid].end<=item.start)lo=mid+1;
    else hi=mid;
  }
  return lo<lane.length&&lane[lo].start<item.end;
}

// Each disconnected overlap group has its own width. A task ending at
// another task's start releases the column immediately.
export function layoutDay(items, { mode, columns = 2, pins = {}, moving, targetColumn, anchor, previewId } = {}) {
  const manual = mode === "manual";
  const minimum = manual ? Math.max(1, Math.min(8, Math.trunc(columns) || 2)) : 1;
  const rows = items.filter(item => item.start < item.end).sort(compare);
  const result = [];
  const focus = previewId === undefined ? -1 : rows.findIndex(row => row.id === previewId);
  if (previewId !== undefined && focus < 0) return result;
  for (let i = 0; i < rows.length;) {
    const from = i;
    let until = rows[i++].end;
    while (i < rows.length && rows[i].start < until) until = Math.max(until, rows[i++].end);
    // A preview can only displace neighbours in the destination overlap group.
    if (focus >= 0 && focus < from) break;
    if (focus >= i) continue;
    const group = rows.slice(from, i);
    const lanes = [];
    const placement = new Map();
    const pin = item => {
      if (!manual) return -1;
      const lane = item.id === moving && targetColumn !== undefined ? targetColumn : pins[item.id];
      return Number.isInteger(lane) && lane >= 0 ? Math.min(minimum - 1, lane) : -1;
    };
    const priority = item => item.id === moving ? 0 : pin(item) >= 0 ? 1 : 2;
    const order = manual ? group.slice().sort((a, b) => priority(a) - priority(b) || compare(a, b)) : group;
    // For dense clusters retain the earliest release for each range of
    // lanes. Descending left first preserves the original lowest-free order.
    const base=!manual&&group.length>=96?2**Math.ceil(Math.log2(group.length)):0;
    const ends=base?new Float64Array(2*base).fill(-Infinity):null;
    for (const item of order) {
      const busy = n => manual
        ? lanes[n]?.some(other => intersects(item, other))
        : lanes[n]?.at(-1).end > item.start;
      let column = pin(item);
      if (ends) {
        let n=1;
        while(n<base)n=n*2+Number(ends[n*2]>item.start);
        column=n-base;
        ends[n]=item.end;
        while((n>>=1)>0)ends[n]=Math.min(ends[n*2],ends[n*2+1]);
      } else if (column < 0 || busy(column)) {
        column = 0;
        while (busy(column)) column++;
      }
      (lanes[column] ??= []).push(item);
      placement.set(item, column);
    }
    const count = Math.max(minimum, lanes.length);
    // Swap whole lanes within this cluster, preserving overlap constraints.
    if (!manual && anchor && Number.isFinite(anchor.ratio)) {
      const target = group.find(row => row.id === anchor.id);
      const fromLane = placement.get(target);
      const toLane = Math.min(count - 1, Math.max(0, Math.floor(anchor.ratio * count)));
      if (target && fromLane !== toLane) {
        [lanes[fromLane], lanes[toLane]] = [lanes[toLane], lanes[fromLane]];
        for (const column of [fromLane, toLane]) {
          for (const row of lanes[column]) placement.set(row, column);
        }
      }
    }
    for (const item of group) {
      const column = placement.get(item);
      let span = 1;
      while (!manual && column + span < count &&
          !occupied(lanes[column + span],item)) span++;
      result.push({ ...item, column, columns: count, span });
    }
  }
  return result;
}
