{{- define "noesis.name" -}}
{{- .Chart.Name -}}
{{- end -}}

{{- define "noesis.fullname" -}}
{{- printf "%s-%s" .Release.Name .Chart.Name | trunc 63 | trimSuffix "-" -}}
{{- end -}}

{{- define "noesis.labels" -}}
app.kubernetes.io/name: {{ include "noesis.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/version: {{ .Chart.AppVersion | quote }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
helm.sh/chart: {{ printf "%s-%s" .Chart.Name .Chart.Version }}
{{- end -}}

{{- define "noesis.image" -}}
{{- printf "%s:%s" .Values.image.repository (default .Chart.AppVersion .Values.image.tag) -}}
{{- end -}}

{{- define "noesis.secretName" -}}
{{- default (printf "%s-secrets" (include "noesis.fullname" .)) .Values.secrets.existingSecret -}}
{{- end -}}

{{/* Env block shared by server and worker deployments. */}}
{{- define "noesis.env" -}}
- name: DATABASE_URL
  valueFrom:
    secretKeyRef:
      name: {{ include "noesis.secretName" . }}
      key: databaseUrl
- name: REDIS_URL
  valueFrom:
    secretKeyRef:
      name: {{ include "noesis.secretName" . }}
      key: redisUrl
- name: API_KEY
  valueFrom:
    secretKeyRef:
      name: {{ include "noesis.secretName" . }}
      key: apiKey
      optional: true
- name: OPENAI_API_KEY
  valueFrom:
    secretKeyRef:
      name: {{ include "noesis.secretName" . }}
      key: openaiApiKey
      optional: true
- name: ANTHROPIC_API_KEY
  valueFrom:
    secretKeyRef:
      name: {{ include "noesis.secretName" . }}
      key: anthropicApiKey
      optional: true
- name: GITHUB_TOKEN
  valueFrom:
    secretKeyRef:
      name: {{ include "noesis.secretName" . }}
      key: githubToken
      optional: true
- name: AZURE_DEVOPS_TOKEN
  valueFrom:
    secretKeyRef:
      name: {{ include "noesis.secretName" . }}
      key: azureDevopsToken
      optional: true
{{- end -}}
