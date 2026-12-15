# StandIn

กล้องมือถือที่แทนตัวคุณด้วยโมเดล 3D: จับท่าทาง สีหน้า และนิ้วมือด้วย MediaPipe แล้ววางโมเดล VRM ไว้ตรงตำแหน่งและมุมเดียวกับตัวคนในภาพ ทุกอย่างทำงานในเครื่อง วิดีโอไม่ถูกส่งออกไปไหน และสถิติการใช้งานที่ MediaPipe ส่งให้ Google ตามปกติก็ถูกบล็อกไว้

*A phone camera that replaces you with a 3D avatar (VRM), placed where you stand in the picture. Runs entirely on the device.*

**ลองใช้:** https://nawatpim.com/standin-cam/ หรือติดตั้ง APK สำหรับ Android 10 ขึ้นไปจาก [Releases](https://github.com/nawat-john/standin-cam/releases) (ต้องอนุญาตให้ติดตั้งแอปจากแหล่งที่ไม่รู้จัก)

- ครั้งแรกโหลดราว 44 MB แล้วเก็บไว้ในเครื่อง ครั้งต่อไปใช้ได้แม้ไม่มีเน็ต ติดตั้งเป็นแอปได้จาก "ตั้งค่า" หรือเมนูของ Chrome
- อัดวิดีโอพร้อมเสียงและถ่ายรูปได้ ตรงกับภาพบนจอแต่ไม่มีปุ่ม วิดีโอเขียนลงเครื่องตลอดเวลาที่อัด ไม่กองใน RAM ถ้าแอปปิดไปก่อนบันทึก เปิดใหม่แล้วจะถามอีกครั้ง
- ยืนให้เห็นหัวกับไหล่ครั้งหนึ่งก่อน จากนั้นเข้าใกล้จนเห็นแค่ลำตัวหรือครึ่งตัวก็ยังจับท่าต่อได้
- ถ้ามือถือทำงานไม่ทัน แอปลดความละเอียดเองทีละขั้น ดูขั้นปัจจุบันได้ที่ท้าย "ตั้งค่า"

## รันเอง
ต้องมี Node 24
```sh
npm ci
npm run setup   # โหลดโมเดล MediaPipe ลง public/
npm test
npm run dev
```
Service worker (`sw.js`) ทำงานเฉพาะหน้าที่ build แล้ว ตรวจหน้าที่ build แล้วใน Chrome จริงด้วย `npm run build` แล้ว `node tools/app.mjs record` (หรือ `offline`, `shots`, `ram`) ต้องมี ffmpeg

## APK
ต้องมี Java 21 และ Android SDK หรือให้ GitHub Actions build ให้: `npm version minor && git push --follow-tags` แล้ว APK จะไปอยู่ใน Releases ลองบนมือถือหรือ emulator ที่ต่อ adb ไว้ด้วย `node tools/phone.mjs app-debug.apk`

## เอกสาร
- [PLAN.md](PLAN.md) โจทย์
- [DESIGN.md](DESIGN.md) แบบ ผลการวัด และสถานะงาน

## โมเดล
เพิ่มไฟล์ `.vrm` ของคุณเองได้จากหน้า "ตั้งค่า" ไฟล์จะเก็บอยู่ในเครื่องเท่านั้น สีหน้าที่ได้ขึ้นกับไฟล์ ละเอียดจากมากไปน้อย: โมเดลที่รองรับ perfect sync (52 ค่า), โมเดลจาก VRoid Studio (แยกคิ้ว ตา ปาก), VRM ทั่วไป (สีหน้ามาตรฐาน)

โมเดลที่แถมมาคือ [VRM1_Constraint_Twist_Sample](https://github.com/vrm-c/vrm-specification/tree/master/samples/VRM1_Constraint_Twist_Sample) (c) 2022 pixiv Inc. ใช้ตาม [VRM Public License 1.0](https://vrm.dev/licenses/1.0/) ซึ่งเจ้าของอนุญาตให้ดัดแปลงและแจกต่อได้ ย่อ texture แล้วด้วย `tools/slim.mjs` ห้ามนำโมเดลไปใช้ในทางต่อต้านสังคมหรือสร้างความเกลียดชัง
