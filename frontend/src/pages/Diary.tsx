import { useEffect, useState } from 'react';
import { Container } from '@/components/layout/Container';
import { SlideUp, StaggerChildren, StaggerItem } from '@/components/animations/PageTransition';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { formatDate } from '@/lib/utils';
import type { DiaryEntry } from '@/types';

export default function Diary() {
  const [entries, setEntries] = useState<DiaryEntry[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch('/api/diary')
      .then((res) => res.json())
      .then((data) => {
        setEntries(data.entries || []);
        setLoading(false);
      })
      .catch(() => setLoading(false));
  }, []);

  return (
    <Container>
      <SlideUp className="py-12">
        <h1 className="text-3xl font-bold">日记</h1>
        <p className="mt-2 text-muted-foreground">记录生活的点滴</p>
      </SlideUp>

      {loading ? (
        <div className="py-20 text-center text-muted-foreground">加载中...</div>
      ) : entries.length === 0 ? (
        <div className="py-20 text-center text-muted-foreground">暂无日记</div>
      ) : (
        <StaggerChildren className="space-y-4 pb-12">
          {entries.map((entry) => (
            <StaggerItem key={entry.id}>
              <Card>
                <CardHeader>
                  <CardTitle className="text-lg">{entry.title}</CardTitle>
                  <div className="flex items-center gap-2 text-sm text-muted-foreground">
                    <span>{formatDate(entry.date)}</span>
                    {entry.mood && <span>{entry.mood}</span>}
                  </div>
                </CardHeader>
                <CardContent>
                  <p className="whitespace-pre-wrap text-muted-foreground">
                    {entry.content}
                  </p>
                </CardContent>
              </Card>
            </StaggerItem>
          ))}
        </StaggerChildren>
      )}
    </Container>
  );
}
