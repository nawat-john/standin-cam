# StandIn

กล้องมือถือที่แทนตัวคุณด้วยโมเดล 3D: จับท่าทาง สีหน้า และนิ้วมือด้วย MediaPipe แล้ววางโมเดล VRM ไว้ตรงตำแหน่งและมุมเดียวกับตัวคนในภาพ ทุกอย่างทำงานในเครื่อง วิดีโอไม่ถูกส่งออกไปไหน

*A phone camera that replaces you with a 3D avatar (VRM), placed where you stand in the picture. Runs entirely on the device.*

**ลองใช้:** https://nawat-john.github.io/standin-cam/

## รันเอง
ต้องมี Node 24
```sh
npm ci
npm run setup   # โหลดโมเดล MediaPipe ลง public/
npm test
npm run dev
```

## เอกสาร
- [PLAN.md](PLAN.md) โจทย์
- [DESIGN.md](DESIGN.md) แบบ ผลการวัด และสถานะงาน

โมเดลที่แถมมาเป็นหุ่นตัวอย่าง เพิ่มไฟล์ `.vrm` ของคุณเองได้จากหน้า "ตั้งค่า" ไฟล์จะเก็บอยู่ในเครื่องเท่านั้น
