import { Container } from '@/components/layout/Container';
import { SlideUp } from '@/components/animations/PageTransition';

export default function AdminMedia() {
  return (
    <Container>
      <SlideUp className="py-12">
        <h1 className="text-3xl font-bold">媒体管理</h1>
        <p className="mt-2 text-muted-foreground">管理上传的媒体文件</p>
      </SlideUp>

      <div className="py-20 text-center text-muted-foreground">
        媒体管理功能开发中...
      </div>
    </Container>
  );
}
