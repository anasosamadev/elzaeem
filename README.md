# «الزعيم» — مدرسة تعليم سواقة

موقع كامل لمدرسة تعليم سواقة: حجز حصص، تسجيل دخول، ولوحة إدارة.
كل تسجيل / دخول / حجز بيتبعت عنه إشعار على الإيميل.

## الستاك

- **Node.js 22+** — سيرفر `http` مدمج، من غير أي فريموورك.
- **Postgres** على [Neon](https://neon.tech) — طبقة `src/pg-sync.js` + `src/pg-worker.js` متنقلة من مشروع `dmp-platform` (نفس واجهة الاستعلامات المتزامنة).
- **Render** للنشر (`render.yaml` جاهز).
- **Resend** لإرسال الإيميلات (API بسيطة من غير مكتبات).

## التشغيل المحلي

```bash
cp .env.example .env       # حط ADMIN_PASSWORD
npm install                # مرة واحدة (مكتبة pg)
npm start                  # http://localhost:8090
```

من غير `DATABASE_URL` السيرفر بيستخدم SQLite المدمجة في Node (ملف في `data/`) — مناسب للتجربة بس.

## متغيرات البيئة المهمة

| المتغير | الوظيفة |
| --- | --- |
| `DATABASE_URL` | رابط Postgres من Neon. إلزامي في الإنتاج. |
| `ADMIN_EMAIL` / `ADMIN_PASSWORD` | حساب الإدارة اللي بيتعمل أول تشغيل. |
| `NOTIFY_EMAIL` | الإيميل اللي بتوصله الإشعارات. |
| `RESEND_API_KEY` | مفتاح إرسال الإيميلات. |
| `MAIL_FROM` | المُرسل المعتمد في Resend. |
| `BASE_URL` | رابط الموقع النهائي. |
| `BRAND_NAME` / `BRAND_PHONE` / `BRAND_ADDRESS` | هوية المدرسة الظاهرة في الموقع. |
| `MAX_PER_SLOT` | أقصى عدد حجوزات في نفس الميعاد (افتراضي 2). |

## الـAPI

| المسار | الوظيفة |
| --- | --- |
| `GET /healthz` | فحص صحة الخدمة + نوع القاعدة |
| `GET /api/brand` | اسم المدرسة، الباقات، المواعيد |
| `POST /api/register` | حساب جديد (إشعار إيميل) |
| `POST /api/login` | دخول (إشعار إيميل) |
| `POST /api/logout` | خروج |
| `GET /api/me` | المستخدم الحالي |
| `GET /api/availability?day=YYYY-MM-DD` | المواعيد المتاحة في يوم |
| `POST /api/bookings` | حجز جديد (إشعار إيميل) |
| `GET /api/bookings` | حجوزاتي |
| `POST /api/bookings/:id/cancel` | إلغاء حجز (إشعار إيميل) |
| `GET /api/admin/bookings` | كل الحجوزات (إدارة) |
| `POST /api/admin/bookings/:id/status` | تغيير حالة حجز (إشعار إيميل) |
| `POST /api/admin/packages/:code` | تحديد سعر باقة |
| `GET /api/admin/notifications` | سجل الإشعارات |

## النشر

1. ريبو GitHub: `anasosamadev/elzaeem`.
2. Neon: مشروع جديد → خد `DATABASE_URL` (مع `?sslmode=require`).
3. Render: Web Service من الريبو، Build: `npm install --omit=dev`، Start: `npm start`، Health: `/healthz`، وحط متغيرات البيئة.
4. أول ما الخدمة تقوم: افتح `/admin` وادخل بـ `ADMIN_EMAIL` + `ADMIN_PASSWORD`.

> الخطة المجانية على Render بتنام بعد فترة خمول، وأول طلب بعدها بياخد ثواني زيادة. البيانات نفسها محفوظة في Neon، مش على القرص.

## هوية «الزعيم»

الألوان كلها متغيرات في أول `public/css/style.css` (`--navy`, `--gold`, ...). اللوجو في `public/img/logo.svg` — استبدل الملف بأي SVG بنفس الاسم وهيبان في كل الصفحات.
