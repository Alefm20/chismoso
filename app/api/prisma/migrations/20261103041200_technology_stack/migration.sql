-- CreateEnum
CREATE TYPE "TechCategory" AS ENUM ('FRONTEND', 'BACKEND', 'DATABASE', 'DEVOPS', 'CLOUD', 'MOBILE', 'TESTING', 'OTHER');

-- CreateTable
CREATE TABLE "Technology" (
    "id" TEXT NOT NULL,
    "category" "TechCategory" NOT NULL,
    "name" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Technology_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CandidateSkill" (
    "id" TEXT NOT NULL,
    "profileId" TEXT NOT NULL,
    "technologyId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CandidateSkill_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Technology_category_name_key" ON "Technology"("category", "name");

-- CreateIndex
CREATE INDEX "CandidateSkill_profileId_idx" ON "CandidateSkill"("profileId");

-- CreateIndex
CREATE UNIQUE INDEX "CandidateSkill_profileId_technologyId_key" ON "CandidateSkill"("profileId", "technologyId");

-- AddForeignKey
ALTER TABLE "CandidateSkill" ADD CONSTRAINT "CandidateSkill_profileId_fkey" FOREIGN KEY ("profileId") REFERENCES "CandidateProfile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CandidateSkill" ADD CONSTRAINT "CandidateSkill_technologyId_fkey" FOREIGN KEY ("technologyId") REFERENCES "Technology"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- SeedCatalog: catálogo fijo inicial de tecnologías por categoría.
INSERT INTO "Technology" ("id", "category", "name") VALUES
  (gen_random_uuid(), 'FRONTEND', 'React'),
  (gen_random_uuid(), 'FRONTEND', 'Vue'),
  (gen_random_uuid(), 'FRONTEND', 'Angular'),
  (gen_random_uuid(), 'FRONTEND', 'Svelte'),
  (gen_random_uuid(), 'FRONTEND', 'Next.js'),
  (gen_random_uuid(), 'FRONTEND', 'Nuxt'),
  (gen_random_uuid(), 'FRONTEND', 'HTML'),
  (gen_random_uuid(), 'FRONTEND', 'CSS'),
  (gen_random_uuid(), 'FRONTEND', 'Tailwind CSS'),
  (gen_random_uuid(), 'FRONTEND', 'Bootstrap'),
  (gen_random_uuid(), 'FRONTEND', 'JavaScript'),
  (gen_random_uuid(), 'FRONTEND', 'TypeScript'),
  (gen_random_uuid(), 'FRONTEND', 'Redux'),
  (gen_random_uuid(), 'FRONTEND', 'jQuery'),
  (gen_random_uuid(), 'BACKEND', 'Node.js'),
  (gen_random_uuid(), 'BACKEND', 'Express'),
  (gen_random_uuid(), 'BACKEND', 'NestJS'),
  (gen_random_uuid(), 'BACKEND', 'Django'),
  (gen_random_uuid(), 'BACKEND', 'Flask'),
  (gen_random_uuid(), 'BACKEND', 'FastAPI'),
  (gen_random_uuid(), 'BACKEND', 'Spring Boot'),
  (gen_random_uuid(), 'BACKEND', 'Laravel'),
  (gen_random_uuid(), 'BACKEND', 'Ruby on Rails'),
  (gen_random_uuid(), 'BACKEND', 'ASP.NET'),
  (gen_random_uuid(), 'BACKEND', 'Java'),
  (gen_random_uuid(), 'BACKEND', 'Python'),
  (gen_random_uuid(), 'BACKEND', 'PHP'),
  (gen_random_uuid(), 'BACKEND', 'Go'),
  (gen_random_uuid(), 'BACKEND', 'Ruby'),
  (gen_random_uuid(), 'BACKEND', 'C#'),
  (gen_random_uuid(), 'DATABASE', 'PostgreSQL'),
  (gen_random_uuid(), 'DATABASE', 'MySQL'),
  (gen_random_uuid(), 'DATABASE', 'MongoDB'),
  (gen_random_uuid(), 'DATABASE', 'Redis'),
  (gen_random_uuid(), 'DATABASE', 'SQLite'),
  (gen_random_uuid(), 'DATABASE', 'SQL Server'),
  (gen_random_uuid(), 'DATABASE', 'Oracle'),
  (gen_random_uuid(), 'DATABASE', 'Elasticsearch'),
  (gen_random_uuid(), 'DATABASE', 'DynamoDB'),
  (gen_random_uuid(), 'DEVOPS', 'Docker'),
  (gen_random_uuid(), 'DEVOPS', 'Kubernetes'),
  (gen_random_uuid(), 'DEVOPS', 'Jenkins'),
  (gen_random_uuid(), 'DEVOPS', 'GitHub Actions'),
  (gen_random_uuid(), 'DEVOPS', 'GitLab CI'),
  (gen_random_uuid(), 'DEVOPS', 'Terraform'),
  (gen_random_uuid(), 'DEVOPS', 'Ansible'),
  (gen_random_uuid(), 'DEVOPS', 'Nginx'),
  (gen_random_uuid(), 'DEVOPS', 'Linux'),
  (gen_random_uuid(), 'CLOUD', 'AWS'),
  (gen_random_uuid(), 'CLOUD', 'Azure'),
  (gen_random_uuid(), 'CLOUD', 'Google Cloud'),
  (gen_random_uuid(), 'CLOUD', 'Vercel'),
  (gen_random_uuid(), 'CLOUD', 'Heroku'),
  (gen_random_uuid(), 'CLOUD', 'DigitalOcean'),
  (gen_random_uuid(), 'CLOUD', 'Cloudflare'),
  (gen_random_uuid(), 'MOBILE', 'React Native'),
  (gen_random_uuid(), 'MOBILE', 'Flutter'),
  (gen_random_uuid(), 'MOBILE', 'Swift'),
  (gen_random_uuid(), 'MOBILE', 'Kotlin'),
  (gen_random_uuid(), 'MOBILE', 'Android'),
  (gen_random_uuid(), 'MOBILE', 'iOS'),
  (gen_random_uuid(), 'MOBILE', 'Expo'),
  (gen_random_uuid(), 'TESTING', 'Jest'),
  (gen_random_uuid(), 'TESTING', 'Vitest'),
  (gen_random_uuid(), 'TESTING', 'Cypress'),
  (gen_random_uuid(), 'TESTING', 'Playwright'),
  (gen_random_uuid(), 'TESTING', 'Selenium'),
  (gen_random_uuid(), 'TESTING', 'JUnit'),
  (gen_random_uuid(), 'TESTING', 'pytest'),
  (gen_random_uuid(), 'OTHER', 'Git'),
  (gen_random_uuid(), 'OTHER', 'GraphQL'),
  (gen_random_uuid(), 'OTHER', 'REST'),
  (gen_random_uuid(), 'OTHER', 'gRPC'),
  (gen_random_uuid(), 'OTHER', 'WebSockets'),
  (gen_random_uuid(), 'OTHER', 'Figma');
