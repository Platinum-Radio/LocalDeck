export type CronPlan={
 kind:'interval'|'daily'|'weekly'|'cron';
 minutes:number;
 time:string;
 weekday:number;
 expression:string;
};
export type CronInput={name:string;file:string;plan:CronPlan;enabled:boolean;timeout:number};
export type CronRun={
 startedAt:string;
 finishedAt:string;
 status:'success'|'failed'|'timeout'|'cancelled'|'skipped';
 code?:number;
 message:string;
};
export type CronJob=CronInput&{id:string;projectId:string;nextAt?:string;running:boolean;runs:CronRun[]};
export type CronRequest={op:'list'|'save'|'toggle'|'run'|'remove';projectId:string;id?:string;input?:CronInput;enabled?:boolean};
export type CronResult={jobs:CronJob[];files:string[];message?:string;truncated:boolean;cancelled?:boolean};
