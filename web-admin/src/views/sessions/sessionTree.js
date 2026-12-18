// The server identifies forks by their session headers. Time is used only to
// keep siblings in a predictable order when their activity changes.
export function sessionTree(rows, active) {
  const index = new Map(rows.map((row, rank) => [row.id, {
    ...row, rank, children:[], live:active(row), liveCount:0, descendants:0,
    ancestors:[], guides:[], depth:0, branchNumber:'', branchLabel:'',
  }]));
  const roots = [];
  for (const node of index.values()) {
    const parent = index.get(node.parentId);
    if (parent && node.isBranch && parent !== node) parent.children.push(node);
    else roots.push(node);
  }
  const seen = new Set();
  function visit(node, root, ancestors, guides, number) {
    seen.add(node.id);
    node.root = root.id;
    node.depth = ancestors.length;
    node.ancestors = ancestors;
    node.guides = guides;
    node.branchNumber = number;
    node.liveCount = Number(node.live);
    node.children = node.children.filter(child => !seen.has(child.id))
      .sort((a,b) => (a.created || 0) - (b.created || 0) || a.id.localeCompare(b.id));
    node.branchLabel = node.isBranch ? (number ? '分支 ' + number : '聊天分支')
      : node.children.length ? '主会话' : '';
    node.children.forEach((child, i) => {
      visit(child, root, [...ancestors,node.id], [...guides, i < node.children.length-1],
        (number ? number + '.' : '') + (i+1));
      node.liveCount += child.liveCount;
      node.descendants += 1 + child.descendants;
      node.rank = Math.min(node.rank, child.rank);
    });
  }
  for (const root of roots) visit(root,root,[],[],'');
  for (const item of index.values()) {
    if (seen.has(item.id)) continue;
    // Tolerate a malformed snapshot without making a running row disappear.
    item.parentId = null;
    roots.push(item);
    visit(item,item,[],[],'');
  }
  roots.sort((a,b) => a.rank-b.rank);
  return { index, roots, count:rows.filter(row=>row.isBranch).length };
}

// Searching for a child keeps its path visible, even if an ancestor had
// previously been folded. Clearing the search restores the original folds.
export function flattenTree(roots, folded = new Set(), matches = null) {
  const result = [];
  function add(node) {
    if (matches && !matches.has(node.id)) return;
    const closed = !matches && folded.has(node.id);
    result.push({...node, closed});
    if (!closed) node.children.forEach(add);
  }
  roots.forEach(add);
  return result;
}

export function withAncestors(index, ids) {
  const visible = new Set(ids);
  for (const id of ids) {
    for (const key of index.get(id)?.ancestors || []) visible.add(key);
  }
  return visible;
}
