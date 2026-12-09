# M7011E course requirements


Dynamic Web System Requirements
Learning Objective: Understand dynamic web systems
The system must be dynamic, meaning content changes based on user
interactions or data (e.g., user profiles, real-time updates).

REQ1: Students must propose a project proposal document and get it approved
by the instructors

REQ2: System must demonstrate content adaptation based on approved
proposal design, specifically the system must implement at least two types of
dynamic behavior (e.g., user-specific content, real-time data updates, adaptive
interfaces)

Full-stack Requirements
Learning Objective: Build dynamic web systems
The system must be a full-stack web application with frontend, backend, and database components,
and be based on microservices architecture.

REQ3: System must include functional frontend using React, Vue, Angular, or similar modern frontend
framework. Note: Minimal focus, backend emphasis

REQ4: System must include backend API built with Node.js, Python, or Go (recommended)

REQ5: System must achieve minimum 50% code coverage on backend services (UI testing not
required)

REQ6: System must include functional GitHub CI pipeline and Argo GitOps

REQ7: System must include at least 2 endpoint failure test cases per service or component (e.g.,
unauthorized access, validation errors)

REQ8: System must select and implement a suitable database technology (e.g., PostgreSQL,
MongoDB) with justification for the choice based on project requirements

REQ9: System must include documented and well-designed database schema with proper
relationships (must be able to explain and motivate design choices)

Cloud-Native Deployment Requirements
Learning Objective: Deploy and manage web systems in cloud environments
The system must be deployed in a cloud-native manner using containerization
and orchestration tools.

REQ10: System must include Docker containerization

REQ11: System must implement microservices architecture with multiple logical
services (e.g., user service, content service)

REQ12: System must include Kubernetes deployment for all components using
Helm charts

REQ13: Project must include observability and monitoring tools (Prometheus,
Grafana, or equivalent)

API Design & Communication Requirements
Learning Objective: Create application-programming interface
The system must expose a well-designed API for frontend-backend
communication and inter-service communication.

REQ14: System must implement RESTful API with proper HTTP methods and
status codes

REQ15: System must implement loosely coupled architecture where individual
microservices can be updated and restarted separately, e.g., implement an event-
driven architecture using message queues (RabbitMQ, Kafka) for intra-
communication between microservices

REQ16: System must include comprehensive API documentation using OpenAPI,
Swagger, or AsyncAPI specifications

System Design & Architecture Requirements
Learning Objective: Model, simulate, predict and evaluate web systems
The system must demonstrate sound architectural design principles and
performance considerations.

REQ17: Project must include comprehensive architecture diagram using C4
model or equivalent architectural documentation, and documentation in GitHub
repository

REQ18: Project must include performance analysis with load testing results and
bottleneck identification

REQ19: Project must include implemented script or tool that generates traffic to
simulate system load

Security & Ethics Requirements
Learning Objective: Ethical handling of sensitive data
The system must implement security best practices and consider ethical implications of data handling.

REQ20: System must implement secure authentication using JWT or OAuth 2.0 based on Keycloak

REQ21: System must provide authorization mechanisms to restrict access to sensitive data and operations based
on user roles

REQ22: Project must include documented protection against SQL injection and XSS attacks

REQ23: Project must implement HTTPS for all communications using SSL/TLS certificates (automatic via Let's
Encrypt)

REQ24: Project must include documentation of certificate management and automatic renewal processes

REQ25: Project must include GDPR compliance considerations and data privacy measures documentation

REQ26: Project must document how data privacy measures (e.g., data minimization, user consent) are
implemented

REQ27: Project must include ethical analysis of sensitive data handling, privacy implications, and societal impact
