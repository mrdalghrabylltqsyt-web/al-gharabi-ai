# صورة إنتاج عامة لأي منصة تشغيل تدعم Dockerfile وPORT.
# لا تحتوي أي سر: كل الأسرار تُمرَّر كمتغيرات بيئة وقت التشغيل.
# السبب: المنصات المجانية تتغيّر شروطها، فنبقي الصورة محايدة (منفذ واحد،
# عملية واحدة) لتعمل على أي مستضيف يحقن PORT ويشغّل Express.
FROM node:22-slim AS build
WORKDIR /app
# NODE_ENV=production هنا ضروري ليبني Vite حزمة الواجهة بوضع الإنتاج (Vite يحترم
# NODE_ENV المضبوطة مسبقاً، فمع development يختار فرع React التطويري غير المصغّر).
# لا يؤثر على تثبيت الاعتماديات: npm ci يُثبّت devDependencies (vite/esbuild) دائماً،
# و--include=dev يجعل ذلك صريحاً ومحصّناً ضد أي تغيّر مستقبلي في سلوك npm.
ENV NODE_ENV=production
# git مطلوب **زمن البناء** فقط: تبني حزمة المصدر الموثوقة من الشجرة المتتبَّعة
# (`git ls-files`) وتربطها بالـcommit (`git rev-parse HEAD`). الصورة النهائية بلا git.
RUN apt-get update && apt-get install -y --no-install-recommends git \
    && rm -rf /var/lib/apt/lists/*
# الاعتماديات أولاً ليبقى هذا الملف الطبقي مُخزَّناً بين البناءات.
COPY package.json package-lock.json ./
# --include=dev صريح: مرحلة البناء تحتاج vite/esbuild/typescript (devDependencies)
# رغم NODE_ENV=production، فلا نعتمد على سلوك npm الافتراضي القابل للتغيّر.
RUN npm ci --include=dev --no-audit --no-fund
COPY . .
# vite build ثم حزمة المصدر الموثوقة ثم تجميع server.ts إلى dist/server.cjs.
RUN npm run build
# لقطة ثغرات مكتبات الإنتاج زمن البناء ليعرفها المهندس المشرف على الخادم الحي (فحص auth.dependencies).
# تكتب الملف دائماً ولا تُفشل البناء أبداً، وتبقى خارج dist فلا تُخدم علناً.
RUN node scripts/dep-audit-snapshot.mjs /app/dep-audit.json

FROM node:22-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production
# الاعتماديات الإنتاجية فقط في الصورة النهائية (أصغر وأقل سطح هجوم).
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
COPY --from=build /app/dist ./dist
COPY --from=build /app/dep-audit.json ./dep-audit.json
# حزمة المصدر الموثوقة المُجمَّعة زمن البناء (شجرة المشروع الكاملة + commit + بصمة)
# موجودة داخل dist/dr-source أصلاً، فهي منسوخة مع dist. لا .git ولا سرّ داخل الصورة.
# نظام DR يقرأها وقت التشغيل ليبني نسخة مصدر كاملة (SOURCE_INCOMPLETE لا يُخفَّف).
# مجلد حالة افتراضي يُستبدل بقرص دائم عند توفره؛ Postgres هو المخزن الدائم.
ENV STATE_DIR=/data
RUN mkdir -p /data && chown -R node:node /data
USER node
# PORT يحقنه المستضيف؛ الافتراضي 3000 للمطابقة مع server.ts.
ENV PORT=3000
# حدّ كومة V8 أقل من سقف الحاوية الفعلي على Render Free (512MB، مؤكَّد عبر
# Render Metrics API — لا 256MB كما افتُرض سابقاً خطأً). السقف السابق 192MB كان
# يُستهلَك فعلياً خلال نحو ساعة من التشغيل (مؤكَّد من سجلات الإنتاج: رسالة
# "JavaScript heap out of memory" متكررة كل ساعة على كل نسخة، تسبق مباشرة كل
# انهيار server_failed برمز 139 — وهو ليس segfault حقيقياً بل انهيار V8 عند
# امتلاء الكومة). 400MB يترك هامشاً ~112MB للـRSS والـbuffers خارج الكومة تحت
# سقف الحاوية 512MB، وما زال أقل من السقف الفعلي فلا يُسقط OOM killer للحاوية.
ENV NODE_OPTIONS=--max-old-space-size=400
EXPOSE 3000
# يخدم الخادم /healthz لفحص حياة العملية (liveness) بلا اعتماد على التخزين.
HEALTHCHECK --interval=30s --timeout=10s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "dist/server.cjs"]
