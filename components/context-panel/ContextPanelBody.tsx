"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { CATEGORIES, type Category, type PanelProps } from "@/lib/context-panel/analysis";
import { BrowserCard, type BrowserSort } from "./BrowserCard";
import { CommandsCard } from "./CommandsCard";
import { CurrentCard } from "./CurrentCard";
import { EventsCard } from "./EventsCard";
import { FilesCard } from "./FilesCard";
import { StatsCard } from "./StatsCard";
import { TimelineCard } from "./TimelineCard";
import { TimingCard } from "./TimingCard";
import { TokensCard } from "./TokensCard";

interface Props {
  props: PanelProps;
  selected: number | null;
  onSelectStep: (step: number | null) => void;
}

export function ContextPanelBody({ props, selected, onSelectStep }: Props) {
  const rootRef = useRef<HTMLDivElement>(null);
  const [browserFilter, setBrowserFilter] = useState("");
  const [browserSort, setBrowserSort] = useState<BrowserSort>("size");
  const [browserDna, setBrowserDna] = useState(false);
  const [browserFocus, setBrowserFocus] = useState<Category | null>(null);
  const [browserExpanded, setBrowserExpanded] = useState<ReadonlySet<string>>(new Set());
  const [browserGroupOpen, setBrowserGroupOpen] = useState<ReadonlySet<Category>>(new Set(CATEGORIES));

  const jumpToCategory = useCallback((cat: Category) => {
    setBrowserFocus(cat);
    setBrowserDna(false);
    setBrowserFilter("");
    rootRef.current?.querySelector<HTMLElement>('[data-ci="browser"]')?.scrollIntoView({ block: "start" });
  }, []);

  const toggleExpanded = useCallback((key: string) => {
    setBrowserExpanded((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  const toggleGroup = useCallback((cat: Category) => {
    setBrowserGroupOpen((current) => {
      const next = new Set(current);
      if (next.has(cat)) next.delete(cat);
      else next.add(cat);
      return next;
    });
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (browserFocus !== null || browserFilter !== "" || browserDna) {
        event.preventDefault();
        setBrowserFocus(null);
        setBrowserFilter("");
        setBrowserDna(false);
        return;
      }
      if (selected !== null) {
        event.preventDefault();
        onSelectStep(null);
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [browserFocus, browserFilter, browserDna, selected, onSelectStep]);

  return (
    <div className="ci-dashboard" ref={rootRef}>
      <div className="ci-row">
        <StatsCard props={props} onJump={jumpToCategory} />
      </div>
      <div className="ci-row">
        <TokensCard props={props} />
        <TimingCard props={props} />
      </div>
      <div className="ci-row ci-cols-main">
        <div className="ci-col">
          <CurrentCard props={props} />
          <TimelineCard props={props} selected={selected} onSelectStep={onSelectStep} onJump={jumpToCategory} />
        </div>
        <div className="ci-col ci-col-browser">
          <BrowserCard
            props={props}
            ui={{
              filter: browserFilter,
              sort: browserSort,
              dna: browserDna,
              catFocus: browserFocus,
              expanded: browserExpanded,
              groupOpen: browserGroupOpen,
            }}
            onFilter={setBrowserFilter}
            onSort={setBrowserSort}
            onDna={setBrowserDna}
            onToggleExpanded={toggleExpanded}
            onToggleGroup={toggleGroup}
            onSelectStep={onSelectStep}
          />
        </div>
      </div>
      <div className="ci-row">
        <EventsCard props={props} onSelectStep={onSelectStep} />
        <FilesCard props={props} />
      </div>
      <div className="ci-row">
        <CommandsCard props={props} />
      </div>
    </div>
  );
}
