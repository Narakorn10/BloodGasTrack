"use client";

import { CirclePlay, X } from "lucide-react";
import { useState } from "react";
import { Button } from "../ui/Button";
import type { Lesson } from "./tourLessons";
import { TourPlayer } from "./TourPlayer";

/** บทเรียนภาพเคลื่อนไหว 1 บท: ปิดไว้ก่อน กดจึงเล่น */
export function LessonCard({ lesson }: { lesson: Lesson }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="rounded-card border border-primary bg-primary-soft p-1">
      <Button variant="ghost" block aria-expanded={open} className="justify-start px-3 text-left" onClick={() => setOpen(!open)}>
        {open ? <X aria-hidden size={20} className="shrink-0" /> : <CirclePlay aria-hidden size={20} className="shrink-0" />}
        ดูวิธีทำ: {lesson.title}
      </Button>
      {open && (
        <div className="rounded-control bg-card p-3">
          <TourPlayer lesson={lesson} />
        </div>
      )}
    </div>
  );
}
