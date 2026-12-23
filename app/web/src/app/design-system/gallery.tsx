"use client";

import { useState } from "react";
import { ChevronsUpDownIcon } from "lucide-react";
import { motion } from "motion/react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Checkbox } from "@/components/ui/checkbox";
import { Switch } from "@/components/ui/switch";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Badge } from "@/components/ui/badge";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { Button as ToastTriggerButton } from "@/components/ui/button";
import { toast } from "sonner";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";

import { PlanCard } from "@/components/assistant/cards/plan-card";
import { PlanGraph } from "@/components/assistant/plans/plan-graph";
import { BackgroundIndicatorView } from "@/components/assistant/shells/background-indicator";
import { SubagentsChipView } from "@/components/assistant/ui/subagents-chip";
import { PlanRow } from "@/components/app/agent/plans-tab";
import type { AgentPlanActivity } from "@/lib/api/agent-plan-types";
import { PLAN_ID, samplePlan, sampleSteps } from "@/components/assistant/plans/plan-fixtures";

const activityStep = (order: number, status: "RUNNING" | "QUEUED", type: string, title: string) => ({
  planId: PLAN_ID, planTitle: "Buscar empleadores de NestJS en Valencia", order, wave: 1, subagentType: type, title, status,
  startedAt: status === "RUNNING" ? new Date(Date.now() - 95_000).toISOString() : null,
  currentAction: status === "RUNNING" ? (order === 1 ? "start_web_search" : "create_company_target") : null,
});
const activityPlan = { id: PLAN_ID, title: "Buscar empleadores de NestJS en Valencia", status: "RUNNING" as const, startedAt: null, approvedAt: null };
const backgroundExamples: { label: string; activity: AgentPlanActivity }[] = [
  { label: "0 activos (no se pinta)", activity: { steps: [], plans: [] } },
  { label: "1 activo", activity: { steps: [activityStep(1, "RUNNING", "buscador-empleadores", "Buscar empresas en Valencia")], plans: [activityPlan] } },
  {
    label: "2 activos",
    activity: {
      steps: [
        activityStep(1, "RUNNING", "buscador-empleadores", "Buscar empresas en Valencia"),
        activityStep(2, "RUNNING", "investigador-web", "Investigar el sector local"),
      ],
      plans: [activityPlan],
    },
  },
];

const planExamples = [
  samplePlan({ status: "PROPOSED" }),
  samplePlan({ status: "RUNNING", claudeCalls: 4 }, sampleSteps(["DONE", "RUNNING", "QUEUED", "PENDING"])),
  samplePlan({ status: "DONE", claudeCalls: 9, summary: "Guardé 5 empresas y las evalué." }, sampleSteps(["DONE", "DONE", "DONE", "DONE_WITH_CONCERNS"])),
  samplePlan({ status: "NEEDS_ATTENTION" }, sampleSteps(["DONE", "NEEDS_CONTEXT", "SKIPPED", "SKIPPED"])),
];

function Section({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <motion.section
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.3 }}
      className="space-y-4 border-b pb-10"
    >
      <h2 className="text-lg font-semibold">{title}</h2>
      <div className="flex flex-wrap items-start gap-4">{children}</div>
    </motion.section>
  );
}

export function DesignSystemGallery() {
  const [dark, setDark] = useState(false);

  return (
    <div className={dark ? "dark" : ""}>
      <div className="min-h-screen bg-background p-8 text-foreground">
        <div className="mx-auto max-w-4xl space-y-10">
          <div className="flex items-center justify-between">
            <h1 className="text-2xl font-bold">Design System — FindWork</h1>
            <div className="flex items-center gap-2">
              <Label htmlFor="dark-mode">Modo oscuro</Label>
              <Switch id="dark-mode" checked={dark} onCheckedChange={setDark} />
            </div>
          </div>

          <Section title="Botones & Badges">
            <Button>Primary</Button>
            <Button variant="secondary">Secondary</Button>
            <Button variant="ghost">Ghost</Button>
            <Button variant="destructive">Destructive</Button>
            <Button variant="outline">Outline</Button>
            <Badge>Default</Badge>
            <Badge variant="secondary">Secondary</Badge>
            <Badge variant="destructive">Destructive</Badge>
            <Badge variant="outline">Outline</Badge>
          </Section>

          <Section title="Inputs">
            <div className="grid w-full max-w-sm gap-2">
              <Label htmlFor="name">Nombre</Label>
              <Input id="name" placeholder="Alejandro" />
            </div>
            <div className="grid w-full max-w-sm gap-2">
              <Label htmlFor="bio">Biografía</Label>
              <Textarea id="bio" placeholder="Cuéntanos sobre tu perfil" />
            </div>
            <div className="grid w-full max-w-sm gap-2">
              <Label>Rol</Label>
              <Select>
                <SelectTrigger className="w-full">
                  <SelectValue placeholder="Selecciona un rol" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="frontend">Frontend</SelectItem>
                  <SelectItem value="backend">Backend</SelectItem>
                  <SelectItem value="fullstack">Fullstack</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </Section>

          <Section title="Searchable / Combobox (apertura animada con Motion)">
            <Popover>
              <PopoverTrigger
                render={
                  <Button variant="outline" className="w-56 justify-between">
                    <span>Seleccionar tecnología</span>
                    <ChevronsUpDownIcon className="size-4 text-muted-foreground" />
                  </Button>
                }
              />
              <PopoverContent className="w-56 p-0">
                <Command>
                  <CommandInput placeholder="Buscar tecnología..." />
                  <CommandList>
                    <CommandEmpty>Sin resultados.</CommandEmpty>
                    <CommandGroup heading="Sugerencias">
                      <CommandItem>React</CommandItem>
                      <CommandItem>Next.js</CommandItem>
                      <CommandItem>NestJS</CommandItem>
                    </CommandGroup>
                  </CommandList>
                </Command>
              </PopoverContent>
            </Popover>
          </Section>

          <Section title="Selección">
            <div className="flex items-center gap-2">
              <Checkbox id="terms" />
              <Label htmlFor="terms">Acepto los términos</Label>
            </div>
            <RadioGroup defaultValue="remote" className="flex gap-4">
              <div className="flex items-center gap-2">
                <RadioGroupItem value="remote" id="remote" />
                <Label htmlFor="remote">Remoto</Label>
              </div>
              <div className="flex items-center gap-2">
                <RadioGroupItem value="hybrid" id="hybrid" />
                <Label htmlFor="hybrid">Híbrido</Label>
              </div>
            </RadioGroup>
          </Section>

          <Section title="Overlays (animados con Motion)">
            <Dialog>
              <DialogTrigger render={<Button>Abrir Dialog</Button>} />
              <DialogContent>
                <DialogHeader>
                  <DialogTitle>Confirmar envío</DialogTitle>
                  <DialogDescription>
                    Esta acción enviará el borrador aprobado.
                  </DialogDescription>
                </DialogHeader>
                <DialogFooter>
                  <Button>Confirmar</Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>

            <Sheet>
              <SheetTrigger
                render={<Button variant="secondary">Abrir Sheet</Button>}
              />
              <SheetContent>
                <SheetHeader>
                  <SheetTitle>Detalle de oportunidad</SheetTitle>
                  <SheetDescription>
                    Panel lateral para revisar una oferta.
                  </SheetDescription>
                </SheetHeader>
              </SheetContent>
            </Sheet>

            <DropdownMenu>
              <DropdownMenuTrigger render={<Button variant="outline">Menú</Button>} />
              <DropdownMenuContent>
                <DropdownMenuLabel>Acciones</DropdownMenuLabel>
                <DropdownMenuSeparator />
                <DropdownMenuItem>Editar</DropdownMenuItem>
                <DropdownMenuItem>Archivar</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>

            <Tooltip>
              <TooltipTrigger render={<Button variant="ghost">Hover</Button>} />
              <TooltipContent>Tooltip de ayuda</TooltipContent>
            </Tooltip>

            <Popover>
              <PopoverTrigger render={<Button variant="outline">Popover</Button>} />
              <PopoverContent>Contenido flotante</PopoverContent>
            </Popover>

            <ToastTriggerButton
              variant="outline"
              onClick={() => toast("Correo enviado correctamente")}
            >
              Lanzar toast
            </ToastTriggerButton>
          </Section>

          <Section title="Avatares">
            <Avatar>
              <AvatarImage src="https://github.com/shadcn.png" alt="avatar" />
              <AvatarFallback>AF</AvatarFallback>
            </Avatar>
          </Section>

          <Section title="Tabs">
            <Tabs defaultValue="ofertas" className="w-full max-w-md">
              <TabsList>
                <TabsTrigger value="ofertas">Ofertas</TabsTrigger>
                <TabsTrigger value="empresas">Empresas</TabsTrigger>
              </TabsList>
              <TabsContent value="ofertas">Listado de ofertas.</TabsContent>
              <TabsContent value="empresas">Listado de empresas.</TabsContent>
            </Tabs>
          </Section>

          <Section title="Tabla">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Empresa</TableHead>
                  <TableHead>Estado</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                <TableRow>
                  <TableCell>Acme Corp</TableCell>
                  <TableCell>Enviado</TableCell>
                </TableRow>
                <TableRow>
                  <TableCell>Globex</TableCell>
                  <TableCell>Pendiente</TableCell>
                </TableRow>
              </TableBody>
            </Table>
          </Section>

          <Section title="Plan del asistente (tarjeta)">
            <ul className="grid w-full max-w-xl gap-3" aria-label="Ejemplos de tarjeta de plan">
              {planExamples.map((plan) => (
                <PlanCard
                  key={plan.status}
                  preview={plan}
                  block={{ planId: PLAN_ID, hash: plan.hash, title: plan.title, status: plan.status }}
                />
              ))}
            </ul>
          </Section>

          <Section title="En segundo plano (indicador)">
            <div className="grid w-full gap-4 sm:grid-cols-3">
              {backgroundExamples.map((ex) => (
                <div key={ex.label} className="space-y-2">
                  <p className="text-xs text-muted-foreground">{ex.label}</p>
                  <BackgroundIndicatorView activity={ex.activity} onOpenPlan={() => {}} />
                </div>
              ))}
            </div>
          </Section>

          <Section title="Indicador de subagentes (composer)">
            <div className="grid w-full gap-4 sm:grid-cols-2">
              {[
                ...backgroundExamples,
                { label: "Preparando (aprobado, sin pasos)", activity: { steps: [], plans: [{ ...activityPlan, status: "APPROVED" as const }] } },
                { label: "Varios planes", activity: { steps: [activityStep(1, "RUNNING", "buscador-empleadores", "Buscar empresas")], plans: [activityPlan, { ...activityPlan, id: "otro-plan", title: "Prospectar clínicas en Miami" }] } },
              ].map((ex) => (
                <div key={ex.label} className="space-y-2">
                  <p className="text-xs text-muted-foreground">{ex.label}</p>
                  <div className="flex items-center gap-1 rounded-2xl border px-2 py-2">
                    <span className="text-xs text-muted-foreground">Sonnet 5.5</span>
                    <SubagentsChipView activity={ex.activity} onOpenPlan={() => {}} />
                  </div>
                </div>
              ))}
            </div>
          </Section>

          <Section title="Pestaña Planes (filas)">
            <div className="w-full overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Plan</TableHead>
                    <TableHead>Skill</TableHead>
                    <TableHead>Estado</TableHead>
                    <TableHead>Pasos</TableHead>
                    <TableHead>Consumo</TableHead>
                    <TableHead>Fecha</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {planExamples.map((plan) => (
                    <PlanRow key={plan.status} plan={plan} onOpen={() => {}} />
                  ))}
                </TableBody>
              </Table>
            </div>
          </Section>

          <Section title="Plan del asistente (grafo por olas)">
            <div className="w-full">
              <PlanGraph steps={sampleSteps(["DONE", "RUNNING", "QUEUED", "PENDING"])} onSelect={() => {}} />
            </div>
          </Section>

          <Section title="Card / Separator / Skeleton">
            <Card className="w-full max-w-sm">
              <CardHeader>
                <CardTitle>Candidatura</CardTitle>
                <CardDescription>Acme Corp — Frontend Engineer</CardDescription>
              </CardHeader>
              <CardContent className="space-y-2">
                <p className="text-sm text-muted-foreground">
                  Última actualización: hoy
                </p>
                <Separator />
                <Skeleton className="h-4 w-3/4" />
                <Skeleton className="h-4 w-1/2" />
              </CardContent>
            </Card>
          </Section>
        </div>
      </div>
    </div>
  );
}
