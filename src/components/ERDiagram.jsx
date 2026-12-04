import React, { useMemo, useRef } from "react";
import {
  isRelationshipApproved,
  isRelationshipRejected,
} from "../lib/migration.js";

const CARD_WIDTH = 250;

function cardHeight(table) {
  return 82 + Math.max(table.columns.length, 1) * 29;
}

function getDefaultPosition(index, columnsPerRow, rowOffsets) {
  const row = Math.floor(index / columnsPerRow);
  const column = index % columnsPerRow;
  return {
    x: 28 + column * 315,
    y: 25 + rowOffsets[row],
  };
}

function connector(source, target, sourcePosition, targetPosition) {
  const sourceMid = sourcePosition.y + cardHeight(source) / 2;
  const targetMid = targetPosition.y + cardHeight(target) / 2;
  const sourceOnRight = targetPosition.x >= sourcePosition.x;
  const start = {
    x: sourcePosition.x + (sourceOnRight ? CARD_WIDTH : 0),
    y: sourceMid,
  };
  const end = {
    x: targetPosition.x + (sourceOnRight ? 0 : CARD_WIDTH),
    y: targetMid,
  };
  const curve = Math.max(45, Math.abs(end.x - start.x) * 0.4);
  const direction = sourceOnRight ? 1 : -1;
  return {
    start,
    end,
    path: `M ${start.x} ${start.y} C ${start.x + curve * direction} ${start.y}, ${end.x - curve * direction} ${end.y}, ${end.x} ${end.y}`,
    labelX: (start.x + end.x) / 2,
    labelY: (start.y + end.y) / 2 - 7,
  };
}

export default function ERDiagram({
  tables,
  relationships,
  decisions,
  positions,
  onPositionChange,
  onRelationshipDecision,
}) {
  const viewportRef = useRef(null);
  const dragRef = useRef(null);
  const columnsPerRow = Math.max(1, Math.ceil(Math.sqrt(tables.length)));
  const rowOffsets = useMemo(() => {
    const offsets = [];
    let next = 0;
    for (let row = 0; row < Math.ceil(tables.length / columnsPerRow); row += 1) {
      offsets.push(next);
      const rowTables = tables.slice(row * columnsPerRow, (row + 1) * columnsPerRow);
      next += Math.max(...rowTables.map(cardHeight)) + 54;
    }
    return offsets;
  }, [columnsPerRow, tables]);
  const nodePositions = Object.fromEntries(
    tables.map((table, index) => [
      table.id,
      positions[table.id] ?? getDefaultPosition(index, columnsPerRow, rowOffsets),
    ])
  );
  const width = Math.max(
    960,
    ...tables.map((table) => nodePositions[table.id].x + CARD_WIDTH + 30)
  );
  const height = Math.max(
    380,
    ...tables.map((table) => nodePositions[table.id].y + cardHeight(table) + 35)
  );
  const tableById = new Map(tables.map((table) => [table.id, table]));

  function startDrag(event, tableId) {
    if (event.target.closest("button")) return;
    const viewport = viewportRef.current;
    if (!viewport) return;
    const bounds = viewport.getBoundingClientRect();
    const position = nodePositions[tableId];
    dragRef.current = {
      tableId,
      pointerId: event.pointerId,
      offsetX: event.clientX - bounds.left + viewport.scrollLeft - position.x,
      offsetY: event.clientY - bounds.top + viewport.scrollTop - position.y,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function moveDrag(event) {
    const drag = dragRef.current;
    const viewport = viewportRef.current;
    if (!drag || drag.pointerId !== event.pointerId || !viewport) return;
    const bounds = viewport.getBoundingClientRect();
    onPositionChange(drag.tableId, {
      x: Math.max(8, event.clientX - bounds.left + viewport.scrollLeft - drag.offsetX),
      y: Math.max(8, event.clientY - bounds.top + viewport.scrollTop - drag.offsetY),
    });
  }

  function endDrag(event) {
    if (dragRef.current?.pointerId !== event.pointerId) return;
    dragRef.current = null;
  }

  function nudgePosition(event, tableId) {
    if (event.target !== event.currentTarget) return;
    const offsets = {
      ArrowLeft: [-20, 0],
      ArrowRight: [20, 0],
      ArrowUp: [0, -20],
      ArrowDown: [0, 20],
    };
    const offset = offsets[event.key];
    if (!offset) return;
    event.preventDefault();
    const current = nodePositions[tableId];
    onPositionChange(tableId, {
      x: Math.max(8, current.x + offset[0]),
      y: Math.max(8, current.y + offset[1]),
    });
  }

  return (
    <section className="panel erd-panel">
      <div className="section-heading">
        <div>
          <span className="eyebrow">ENTITY RELATIONSHIP DIAGRAM</span>
          <h2>Arrange your tables</h2>
          <p>Drag a card to reposition it. Use the existing schema editor below to change table and column definitions.</p>
        </div>
        <div className="erd-legend" aria-label="Relationship legend">
          <span className="legend-approved">Approved</span>
          <span className="legend-pending">Needs review</span>
          <span className="legend-rejected">Rejected</span>
        </div>
      </div>
      <div className="erd-viewport" ref={viewportRef}>
        <div className="erd-stage" style={{ width, height }}>
          <svg
            className="erd-connections"
            width={width}
            height={height}
            role="img"
            aria-label="Visual foreign-key relationship connections"
          >
            <defs>
              <marker id="erd-arrow" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
                <path d="M 0 0 L 8 4 L 0 8 z" />
              </marker>
            </defs>
            {relationships.map((relationship) => {
              const source = tableById.get(relationship.sourceTableId);
              const target = tableById.get(relationship.targetTableId);
              if (!source || !target) return null;
              const from = source.columns.find((column) => column.id === relationship.sourceColumnId);
              const to = target.columns.find((column) => column.id === relationship.targetColumnId);
              if (!from || !to) return null;
              const geometry = connector(
                source,
                target,
                nodePositions[source.id],
                nodePositions[target.id]
              );
              const decision = decisions[relationship.id];
              const approved = isRelationshipApproved(decision);
              const rejected = isRelationshipRejected(decision);
              const status = approved ? "approved" : rejected ? "rejected" : "pending";
              return (
                <g className={`erd-edge-group ${status}`} key={relationship.id}>
                  <title>{`${source.name}.${from.name} references ${target.name}.${to.name} (${status})`}</title>
                  <path
                    className="erd-edge"
                    d={geometry.path}
                    markerEnd={rejected ? undefined : "url(#erd-arrow)"}
                  />
                  <text className="erd-edge-label" x={geometry.labelX} y={geometry.labelY} textAnchor="middle">
                    {status}
                  </text>
                  <text className="erd-cardinality" x={geometry.start.x + 7} y={geometry.start.y - 8}>
                    {relationship.cardinality.sourceToTarget}
                  </text>
                  <text className="erd-cardinality" x={geometry.end.x - 7} y={geometry.end.y - 8} textAnchor="end">
                    {relationship.cardinality.targetToSource}
                  </text>
                </g>
              );
            })}
          </svg>
          {tables.map((table) => {
            const position = nodePositions[table.id];
            const primary = table.columns.find((column) => column.id === table.primaryKey);
            return (
              <article
                className="erd-table-card"
                key={table.id}
                style={{ left: position.x, top: position.y, width: CARD_WIDTH }}
              >
                <div
                  className="erd-card-heading"
                  onPointerDown={(event) => startDrag(event, table.id)}
                  onPointerMove={moveDrag}
                  onPointerUp={endDrag}
                  onPointerCancel={endDrag}
                  onKeyDown={(event) => nudgePosition(event, table.id)}
                  tabIndex={0}
                  aria-label={`Move table ${table.name} with arrow keys`}
                  title="Drag to move; arrow keys also reposition"
                >
                  <span className="erd-card-icon">▦</span>
                  <span className="erd-card-title">
                    <strong>{table.name}</strong>
                    <small>{table.source.sheetName} · {table.rows.length} rows</small>
                  </span>
                  <button
                    type="button"
                    className="erd-edit-link"
                    onClick={() => document.getElementById(`schema-table-${table.id}`)?.scrollIntoView({ behavior: "smooth", block: "center" })}
                  >
                    Edit
                  </button>
                </div>
                <div className="erd-card-columns">
                  {table.columns.map((column) => (
                    <div className="erd-card-column" key={column.id}>
                      <span className={column.id === table.primaryKey ? "erd-pk-icon" : "erd-column-icon"}>
                        {column.id === table.primaryKey ? "PK" : "·"}
                      </span>
                      <span className="erd-column-name">{column.name}</span>
                      <span className="erd-column-type">{column.type}</span>
                    </div>
                  ))}
                </div>
                <div className="erd-card-footer">
                  <span>{table.columns.length} columns</span>
                  {primary ? <span>Key: {primary.name}</span> : <span>No primary key</span>}
                </div>
              </article>
            );
          })}
        </div>
      </div>
      {relationships.length > 0 && (
        <div className="erd-relationship-list">
          {relationships.map((relationship) => {
            const source = tableById.get(relationship.sourceTableId);
            const target = tableById.get(relationship.targetTableId);
            const from = source?.columns.find((column) => column.id === relationship.sourceColumnId);
            const to = target?.columns.find((column) => column.id === relationship.targetColumnId);
            const approved = isRelationshipApproved(decisions[relationship.id]);
            const rejected = isRelationshipRejected(decisions[relationship.id]);
            const sourceColumn = source?.columns.find((column) => column.id === relationship.sourceColumnId);
            const targetColumn = target?.columns.find((column) => column.id === relationship.targetColumnId);
            const canApprove =
              target?.primaryKey === relationship.targetColumnId &&
              sourceColumn?.type === targetColumn?.type;
            return (
              <div className={`erd-relationship-row ${rejected ? "is-rejected" : ""}`} key={relationship.id}>
                <span>{source?.name}.{from?.name}</span>
                <span className="erd-cardinality-label">{relationship.cardinality.sourceToTarget} → {relationship.cardinality.targetToSource}</span>
                <span className="erd-target-label">
                  <strong>{target?.name}.{to?.name}</strong>
                  <small>{relationship.matches} of {relationship.sourceValues} values match · {relationship.confidence}</small>
                </span>
                <span className={`erd-review-status ${approved ? "approved" : rejected ? "rejected" : "pending"}`}>
                  {approved ? "APPROVED" : rejected ? "REJECTED" : "PENDING REVIEW"}
                </span>
                <div className="erd-review-actions">
                  <button
                    type="button"
                    className={`button button-small ${approved ? "button-approved" : "button-secondary"}`}
                    disabled={approved || !canApprove}
                    onClick={() => onRelationshipDecision(relationship.id, "approved")}
                  >
                    {approved ? "✓ Approved" : "Approve"}
                  </button>
                  <button
                    type="button"
                    className={`button button-small ${rejected ? "button-rejected" : "button-secondary"}`}
                    disabled={rejected}
                    onClick={() => onRelationshipDecision(relationship.id, "rejected")}
                  >
                    {rejected ? "Rejected" : "Reject"}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
      <div className="erd-cardinality-note">
        Cardinalities are inferred from observed duplicate and missing foreign-key values; review them before treating suggestions as constraints.
      </div>
    </section>
  );
}
